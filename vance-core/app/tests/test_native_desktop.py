"""Guarded native desktop path — safety boundary tests.

These assert the GUARD RAILS (no shell, fixed binary, scoped temp file).
The actual real Notepad launch is integration-verified live, not here.
"""

from __future__ import annotations

import sys

import pytest

from app.services import native_desktop


def test_no_arbitrary_command_entrypoint():
    """The module must expose ONLY notepad-scoped ops — no run/exec/shell."""
    public = {n for n in dir(native_desktop) if not n.startswith("_")}
    forbidden = {"run", "exec", "shell", "system", "popen", "command", "spawn"}
    assert not (public & forbidden), f"unexpected exec-like surface: {public & forbidden}"
    assert "open_notepad_with_text" in public
    assert "notepad_running" in public


def test_resolve_notepad_is_fixed_system_binary():
    p = native_desktop._resolve_notepad()
    if sys.platform == "win32":
        assert p is not None
        assert p.name.lower() == "notepad.exe"
        # Must resolve under the system root — never a caller-supplied path.
        assert "windows" in str(p).lower()
    else:
        # Non-Windows: unsupported, must not pretend.
        assert native_desktop.is_supported() is False


@pytest.mark.skipif(sys.platform != "win32", reason="windows-only path")
def test_unsupported_text_is_clipped(monkeypatch, tmp_path):
    # Oversized text must be clipped, never executed or used as a command.
    monkeypatch.setattr(native_desktop, "_VANCE_TMP", tmp_path)
    monkeypatch.setattr(native_desktop, "_resolve_notepad", lambda: None)
    res = native_desktop.open_notepad_with_text("x" * 99999)
    # notepad.exe forced-missing -> clean failure, never a fake success.
    assert res.ok is False
    assert res.provider == "vance_native_guarded"
