"""SKILL.md procedural-memory layer (Hermes / OpenClaw pattern, Vance-native).

A *skill* is a folder containing a `SKILL.md` manifest with frontmatter:

    ---
    name: web-research
    description: Search the web and pull readable text from a page.
    tools: web_search, extract_content
    tier: T1
    ---
    # Web research
    Step-by-step procedure the agent can follow…

This layer **discovers** skills (metadata only), **maps** each declared tool to
Vance's known safe action classes (so the UI can show what a skill can do), and
exposes a **mode-aware** view: Simple mode hides the machinery (friendly summary
only); Dev / Your-Own see the full tool mapping + source path + body summary.

Safety — read-only, never executes, never leaks:
  * only `SKILL.md` files are read; arbitrary/secret files (`.env`, `*.key`,
    `*.pem`, `credentials*`, `auth*`) are never read or listed;
  * discovery is confined to the configured dir (path-traversal rejected),
    bounded count + per-file size; parse failures degrade to skip, never raise;
  * the public API returns metadata + a bounded body SUMMARY — never raw secret
    content, never executes a skill. Invocation still goes through /chat + the
    task engine (with approvals), never here. No blind vendoring: shipped
    example skills are Vance-authored.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

_APP_DIR = Path(__file__).resolve().parent.parent  # .../app

_MAX_SKILLS = 200
_MAX_FILE_BYTES = 64 * 1024
_MAX_SUMMARY = 360

# Known safe action/tool classes → (friendly label, risk). A declared tool not
# in this catalog is reported as `unmapped` (honest — never silently trusted).
_TOOL_CATALOG: dict[str, tuple[str, str]] = {
    "web_search": ("Search the web", "safe"),
    "extract_content": ("Read text from a page", "safe"),
    "get_html": ("Inspect page structure", "safe"),
    "scroll": ("Scroll a page", "safe"),
    "navigate": ("Open an allow-listed page", "low"),
    "click": ("Click (asks first)", "medium"),
    "type": ("Type text (asks first)", "medium"),
    "summarize": ("Summarize text", "safe"),
    "plan_text": ("Draft a plan", "safe"),
    "schedule_dry_run": ("Preview a schedule", "safe"),
    "draft_email": ("Draft an email (never sends)", "medium"),
    "remember": ("Stage a memory (you approve)", "safe"),
    "session_search": ("Search past work", "safe"),
}
# Classes a skill may NOT declare — surfaced as a hard warning if present.
_FORBIDDEN_TOOLS = {"payment", "checkout", "purchase", "login", "credential",
                    "password", "download", "file_upload", "delete", "overwrite",
                    "send_email", "send"}

_SECRETISH = re.compile(r"(^\.env)|(\.key$)|(\.pem$)|(^credentials)|(^auth)|(secret)",
                        re.IGNORECASE)


def _skills_dir() -> Path | None:
    raw = os.environ.get("VANCE_SKILL_LAYER_DIR", "").strip()
    p = Path(raw) if raw else (_APP_DIR / "skills")
    return p if p.exists() and p.is_dir() else None


def _parse_frontmatter(raw: str) -> tuple[dict[str, str], str]:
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


def _split_tools(val: str) -> list[str]:
    return [t.strip().lower() for t in re.split(r"[,\n]", val or "") if t.strip()]


def _body_summary(body: str) -> str:
    # First non-heading, non-empty lines, bounded — never the whole file.
    out: list[str] = []
    for line in body.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or s.startswith("---"):
            continue
        out.append(s)
        if sum(len(x) for x in out) > _MAX_SUMMARY:
            break
    return " ".join(out)[:_MAX_SUMMARY]


@dataclass(frozen=True)
class MappedTool:
    name: str
    known: bool
    label: str
    risk: str
    forbidden: bool

    def public(self) -> dict[str, Any]:
        return {"name": self.name, "known": self.known, "label": self.label,
                "risk": self.risk, "forbidden": self.forbidden}


@dataclass(frozen=True)
class Skill:
    id: str
    name: str
    description: str
    tier: str
    tools: list[MappedTool] = field(default_factory=list)
    source_rel: str = ""
    body_summary: str = ""
    parse_warning: str | None = None
    # Content-scan verdict (skill_scanner): "clean" | "warn" | "blocked".
    scan_verdict: str = "clean"
    scan_findings: list[dict[str, Any]] = field(default_factory=list)

    @property
    def risk(self) -> str:
        # A blocked content scan overrides everything — the manifest may
        # declare only safe tools while the body carries the payload.
        if self.scan_verdict == "blocked":
            return "blocked"
        if any(t.forbidden for t in self.tools):
            return "blocked"
        order = {"safe": 0, "low": 1, "medium": 2, "high": 3}
        worst = max((order.get(t.risk, 1) for t in self.tools), default=0)
        return {0: "safe", 1: "low", 2: "medium", 3: "high"}[worst]

    def what_it_can_do(self) -> list[str]:
        return [t.label for t in self.tools if t.known and not t.forbidden]

    def public(self, *, mode: str = "simple") -> dict[str, Any]:
        # Simple mode: friendly summary only (machinery hidden).
        base = {"id": self.id, "name": self.name, "description": self.description,
                "risk": self.risk, "what_it_can_do": self.what_it_can_do()}
        if mode in ("dev", "your_own"):
            base.update({
                "tier": self.tier,
                "tools": [t.public() for t in self.tools],
                "unmapped_tools": [t.name for t in self.tools if not t.known],
                "forbidden_tools": [t.name for t in self.tools if t.forbidden],
                "source": self.source_rel,
                "body_summary": self.body_summary,
                "parse_warning": self.parse_warning,
                "scan": {"verdict": self.scan_verdict,
                         "findings": self.scan_findings},
            })
        return base


def _map_tool(name: str) -> MappedTool:
    if name in _FORBIDDEN_TOOLS:
        return MappedTool(name, known=True, label="NOT ALLOWED", risk="blocked",
                          forbidden=True)
    label, risk = _TOOL_CATALOG.get(name, ("", "low"))
    return MappedTool(name, known=name in _TOOL_CATALOG, label=label or name,
                      risk=risk, forbidden=False)


def _skill_from_manifest(skill_id: str, raw: str, source_rel: str,
                         skill_dir: Path | None = None) -> Skill:
    fm, body = _parse_frontmatter(raw)
    name = fm.get("name", skill_id)
    desc = fm.get("description", "")[:280]
    tier = fm.get("tier", "T1").upper()
    declared = _split_tools(fm.get("tools", "") or fm.get("allowed-tools", ""))
    tools = [_map_tool(t) for t in declared]
    warn = None if fm else "no frontmatter (name/description/tools missing)"
    # Content scan (ToxicSkills class): manifest + bundled files. Never raises.
    from app.services.skill_scanner import scan_skill
    scan = scan_skill(raw, skill_dir)
    return Skill(id=skill_id, name=name, description=desc, tier=tier, tools=tools,
                 source_rel=source_rel, body_summary=_body_summary(body),
                 parse_warning=warn, scan_verdict=scan.verdict,
                 scan_findings=[f.public() for f in scan.findings])


class SkillLayer:
    def __init__(self) -> None:
        self._load_error: str | None = None

    def _discover(self) -> list[Skill]:
        self._load_error = None
        base = _skills_dir()
        if base is None:
            return []
        base_res = base.resolve()
        out: list[Skill] = []
        try:
            # Each skill = a subdirectory containing SKILL.md (Hermes/OpenClaw
            # convention). Also accept a top-level SKILL.md.
            candidates = sorted(base.glob("*/SKILL.md")) + sorted(base.glob("SKILL.md"))
            for f in candidates[:_MAX_SKILLS]:
                fr = f.resolve()
                # Confinement: must live under the configured dir; skip secretish.
                if base_res != fr.parent and base_res not in fr.parents:
                    continue
                if _SECRETISH.search(f.parent.name) or _SECRETISH.search(f.name):
                    continue
                try:
                    raw = f.read_text(encoding="utf-8")[:_MAX_FILE_BYTES]
                except Exception:  # noqa: BLE001
                    continue
                skill_id = (f.parent.name if f.parent.resolve() != base_res
                            else "root")
                rel = str(f.relative_to(base_res)).replace(os.sep, "/")
                # For a folder skill, scan its bundled files too; a bare
                # top-level SKILL.md scans manifest-only (siblings are other
                # skills, not this skill's payload).
                skill_dir = f.parent if f.parent.resolve() != base_res else None
                out.append(_skill_from_manifest(skill_id, raw, rel, skill_dir))
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        return out

    def list(self, *, mode: str = "simple") -> list[dict[str, Any]]:
        return [s.public(mode=mode) for s in self._discover()]

    def get(self, skill_id: str, *, mode: str = "dev") -> dict[str, Any] | None:
        s = next((s for s in self._discover() if s.id == skill_id), None)
        return s.public(mode=mode) if s else None

    def search(self, query: str, *, mode: str = "simple") -> list[dict[str, Any]]:
        q = (query or "").strip().lower()
        if not q:
            return self.list(mode=mode)
        hits = []
        for s in self._discover():
            hay = f"{s.name} {s.description} {' '.join(t.name for t in s.tools)}".lower()
            if q in hay:
                hits.append(s.public(mode=mode))
        return hits

    def status(self) -> dict[str, Any]:
        skills = self._discover()
        return {
            "ok": self._load_error is None,
            "format": "SKILL.md",
            "count": len(skills),
            "dir_configured": _skills_dir() is not None,
            "read_only": True,
            "executes": False,
            "tool_catalog": sorted(_TOOL_CATALOG),
            "forbidden_tools": sorted(_FORBIDDEN_TOOLS),
            "with_forbidden": [s.id for s in skills
                               if any(t.forbidden for t in s.tools)],
            "scanner": {
                "blocked": [s.id for s in skills if s.scan_verdict == "blocked"],
                "warned": [s.id for s in skills if s.scan_verdict == "warn"],
            },
            "load_error": self._load_error,
        }


SKILL_LAYER = SkillLayer()
