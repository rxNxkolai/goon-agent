"""Skills registry — read-only, Vance-native.

Enumerates the *skills* a user can invoke, with safe metadata only (id, name,
description, tier). Two sources:

  1. Built-in agent skills: `app/prompts/agent_*.md` (the user-facing agent
     personas — Echo/Vance/Iris/…). Internal machinery prompts (planner, router,
     risk_classifier, summarizer, recovery) are NOT skills and are excluded.
  2. Optional user skills dir: `VANCE_SKILLS_DIR` (default app/skills/), scanned
     for `*.md` skill manifests with the same frontmatter shape.

Safety (read-only, never executes, never leaks):
  * only `*.md` files, never dotfiles, never files outside the configured dir
    (path is resolved and confined; traversal is rejected);
  * bounded count + per-file size; parse failures degrade to a 'warn', never raise;
  * exposes metadata only — prompt BODIES are never returned by the public API
    (mirrors the tool registry not exposing raw OpenClaw internals).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, asdict
from pathlib import Path

_APP_DIR = Path(__file__).resolve().parent.parent  # .../app
_PROMPTS_DIR = _APP_DIR / "prompts"

_MAX_USER_SKILLS = 200
_MAX_FILE_BYTES = 64 * 1024

# Tier → a coarse risk/capability label the frontend can render.
_TIER_LABEL = {"T0": "safe", "T1": "low", "T2": "medium", "T3": "high"}


@dataclass(frozen=True)
class Skill:
    id: str
    name: str
    title: str
    description: str
    tier: str
    risk: str
    source: str  # "builtin" | "user"
    enabled: bool = True

    def public(self) -> dict:
        return asdict(self)


def _user_dir() -> Path | None:
    raw = os.environ.get("VANCE_SKILLS_DIR", "").strip()
    p = Path(raw) if raw else (_APP_DIR / "skills")
    return p if p.exists() and p.is_dir() else None


def _parse_frontmatter(raw: str) -> tuple[dict, str]:
    """Return (frontmatter dict, body). Tolerant; no YAML dep."""
    fm: dict[str, str] = {}
    body = raw
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", raw, re.S)
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, _, v = line.partition(":")
                fm[k.strip().lower()] = v.strip()
        body = m.group(2)
    return fm, body


def _skill_from_text(file_id: str, raw: str, source: str) -> Skill:
    fm, body = _parse_frontmatter(raw)
    name = fm.get("name", file_id)
    tier = fm.get("tier", "T1").upper()
    # First markdown heading: "# Title — description"
    title, desc = name, ""
    for line in body.splitlines():
        s = line.strip()
        if s.startswith("#"):
            heading = s.lstrip("#").strip()
            # split on em-dash / hyphen-dash variants
            parts = re.split(r"\s+[—–-]\s+", heading, maxsplit=1)
            title = parts[0].strip()
            if len(parts) > 1:
                desc = parts[1].strip()
            continue
        if title and not desc and s:
            desc = s
            break
    return Skill(
        id=file_id, name=name, title=title or name,
        description=desc[:280], tier=tier,
        risk=_TIER_LABEL.get(tier, "low"), source=source,
    )


class SkillsRegistry:
    def __init__(self) -> None:
        self._load_error: str | None = None

    def _builtins(self) -> list[Skill]:
        skills: list[Skill] = []
        try:
            for f in sorted(_PROMPTS_DIR.glob("agent_*.md")):
                try:
                    raw = f.read_text(encoding="utf-8")[:_MAX_FILE_BYTES]
                    skills.append(_skill_from_text(f.stem, raw, "builtin"))
                except Exception:  # noqa: BLE001
                    continue
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        return skills

    def _user_skills(self) -> list[Skill]:
        out: list[Skill] = []
        base = _user_dir()
        if base is None:
            return out
        base_res = base.resolve()
        try:
            for f in sorted(base.glob("*.md"))[:_MAX_USER_SKILLS]:
                # Confinement: reject anything resolving outside the dir or hidden.
                if f.name.startswith("."):
                    continue
                if base_res not in f.resolve().parents and f.resolve().parent != base_res:
                    continue
                try:
                    raw = f.read_text(encoding="utf-8")[:_MAX_FILE_BYTES]
                    out.append(_skill_from_text(f.stem, raw, "user"))
                except Exception:  # noqa: BLE001
                    continue
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        return out

    def list(self) -> list[Skill]:
        return self._builtins() + self._user_skills()

    def get(self, skill_id: str) -> Skill | None:
        return next((s for s in self.list() if s.id == skill_id), None)

    def status(self) -> dict:
        skills = self.list()
        return {
            "ok": self._load_error is None,
            "count": len(skills),
            "builtin": sum(1 for s in skills if s.source == "builtin"),
            "user": sum(1 for s in skills if s.source == "user"),
            "read_only": True,
            "user_dir_configured": _user_dir() is not None,
            "load_error": self._load_error,
        }


SKILLS_REGISTRY = SkillsRegistry()
