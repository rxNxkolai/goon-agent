"""Prompt-templates-as-code loader (TOKEN_OPTIMIZATION_PLAN §prompts).

Templates live in `app/prompts/*.md` with a small frontmatter header
(`--- name / version / tier ---`). Loaded once and cached so the prompt
PREFIX is byte-stable (Anthropic/OpenRouter prompt-cache friendly — never
rebuild prompts via per-call string concat). Missing template ⇒ clear,
loud failure (never a silent empty prompt).
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path

_PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"

REQUIRED = [
    "planner", "router", "risk_classifier", "recovery", "summarizer",
    "agent_vance", "agent_iris", "agent_atlas", "agent_rex", "agent_echo",
    "agent_mira",
]


class PromptNotFoundError(RuntimeError):
    pass


@dataclass(frozen=True)
class Prompt:
    name: str
    version: int
    tier: str
    body: str
    raw: str


def _parse(name: str, raw: str) -> Prompt:
    version = 0
    tier = "T1"
    body = raw
    if raw.startswith("---"):
        end = raw.find("---", 3)
        if end != -1:
            header = raw[3:end]
            body = raw[end + 3:].lstrip("\n")
            for line in header.splitlines():
                line = line.strip()
                if line.startswith("version:"):
                    try:
                        version = int(line.split(":", 1)[1].strip())
                    except ValueError:
                        version = 0
                elif line.startswith("tier:"):
                    tier = line.split(":", 1)[1].strip()
    return Prompt(name=name, version=version, tier=tier, body=body, raw=raw)


class PromptLoader:
    def __init__(self, base: Path = _PROMPTS_DIR) -> None:
        self._base = base
        self._cache: dict[str, Prompt] = {}
        self._lock = threading.Lock()

    def load(self, name: str) -> Prompt:
        with self._lock:
            cached = self._cache.get(name)
            if cached is not None:
                return cached
            path = self._base / f"{name}.md"
            if not path.is_file():
                raise PromptNotFoundError(f"prompt template missing: {name}.md")
            raw = path.read_text(encoding="utf-8")
            p = _parse(name, raw)
            self._cache[name] = p
            return p

    def version(self, name: str) -> int:
        return self.load(name).version

    def validate_all(self) -> dict[str, int]:
        """Return {name: version}; raises if any required prompt is missing."""
        out: dict[str, int] = {}
        for n in REQUIRED:
            out[n] = self.load(n).version
        return out

    def status(self) -> dict:
        try:
            versions = self.validate_all()
            return {"ok": True, "count": len(versions), "versions": versions}
        except PromptNotFoundError as exc:
            return {"ok": False, "error": str(exc)}


PROMPT_LOADER = PromptLoader()
