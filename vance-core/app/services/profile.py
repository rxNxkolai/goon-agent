"""Vance-native profile/persona files (Hermes USER.md / SOUL.md pattern).

  * USER.md    — structured user profile/preferences ("who the user is").
  * PERSONA.md — Vance's persona/instructions (tone, how it behaves).

Both are plain markdown, char-bounded, read fresh on every request (hot reload),
and stored under a gitignored local path. They contain user-authored content
(not secrets); diagnostics surface presence + char counts only, never content.
Safe read/write helpers — never raise into the caller.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

_BASE = Path(__file__).resolve().parent.parent / "storage" / "profile"
_MAX_CHARS = 4000

_DEFAULT_USER = (
    "# User Profile\n\n"
    "Vance reads this to personalize how it helps you. Edit freely — nothing "
    "here is sent anywhere on its own.\n\n"
    "- Name:\n- Timezone:\n- Working hours:\n- Communication style:\n"
    "- Preferences:\n- Do NOT:\n"
)
_DEFAULT_PERSONA = (
    "# Vance Persona\n\n"
    "- Tone: friendly, concise, honest. Apple/Anthropic calm.\n"
    "- Always ask before anything risky; never send, pay, or delete without "
    "your approval.\n"
    "- Prefer the cheapest capable model; show what was done (receipts).\n"
    "- Say what you can't do plainly, with the exact blocker.\n"
)

_NAMES = {"user": ("USER.md", _DEFAULT_USER),
          "persona": ("PERSONA.md", _DEFAULT_PERSONA)}


class ProfileStore:
    def __init__(self, base_dir: Path | str = _BASE) -> None:
        self._base = Path(base_dir)
        self._lock = threading.RLock()

    def _path(self, kind: str) -> Path:
        fname = _NAMES[kind][0]
        return self._base / fname

    def read(self, kind: str) -> str:
        """Read a profile file fresh (hot reload). Returns the default template
        if it does not exist yet. Never raises."""
        if kind not in _NAMES:
            return ""
        try:
            p = self._path(kind)
            if p.exists():
                return p.read_text(encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass
        return _NAMES[kind][1]

    def write(self, kind: str, text: str) -> dict[str, Any]:
        """Write a profile file (char-bounded). Creates the dir. Never raises."""
        if kind not in _NAMES:
            return {"ok": False, "reason": "unknown_kind"}
        text = (text or "")[:_MAX_CHARS]
        try:
            with self._lock:
                self._base.mkdir(parents=True, exist_ok=True)
                self._path(kind).write_text(text, encoding="utf-8")
            return {"ok": True, "kind": kind, "chars": len(text)}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "reason": type(exc).__name__}

    def exists(self, kind: str) -> bool:
        try:
            return self._path(kind).exists()
        except Exception:  # noqa: BLE001
            return False

    def all(self) -> dict[str, Any]:
        return {"user_md": self.read("user"), "persona_md": self.read("persona"),
                "max_chars": _MAX_CHARS}

    def status(self) -> dict[str, Any]:
        """Diagnostics — presence + char counts ONLY (never the content)."""
        return {
            "ok": True,
            "user": {"exists": self.exists("user"), "chars": len(self.read("user"))},
            "persona": {"exists": self.exists("persona"), "chars": len(self.read("persona"))},
            "max_chars": _MAX_CHARS,
            "hot_reload": True,
            "note": "user-authored markdown; content never surfaced in diagnostics",
        }


PROFILE = ProfileStore()
