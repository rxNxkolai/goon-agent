"""Guarded native desktop actions — Vance-policy-bounded fallback.

WHY THIS EXISTS (documented, not hidden):
OpenClaw's `exec` tool is denied on the HTTP `/tools/invoke` surface by
design (`src/security/dangerous-tools.ts` DEFAULT_GATEWAY_HTTP_TOOL_DENY:
exec/shell/spawn/fs_write are immediate-RCE surfaces). Over WS there is
no deterministic single-tool invoke — desktop actions only run through
OpenClaw's autonomous LLM agent loop (`sessions.*`/`agent`), which is
out of this sprint's scope (model credits + non-deterministic). Until
that path is wired (Phase 6+), the *only* deterministic, credit-free way
to land a real desktop demo is a tightly-scoped native path.

GUARD RAILS (this is NOT a shell):
  * exactly two operations: open Notepad, write text into a Notepad doc
  * the ONLY binary ever launched is the resolved Windows `notepad.exe`
  * NO user/LLM-controlled command string, NO shell, NO args passthrough
  * text is written to a Vance-owned temp file under a fixed dir, then
    opened in Notepad (deterministic; no fragile UI keystroke timing)
  * everything routes through the Vance tool registry + risk policy
This module must never grow an arbitrary-command entry point.
"""

from __future__ import annotations

import logging
import os
import re
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger("vance-core.native_desktop")

_VANCE_TMP = Path(tempfile.gettempdir()) / "vance-core-desktop"
_MAX_TEXT = 8192


@dataclass
class DesktopResult:
    ok: bool
    detail: str
    pid: int | None = None
    file: str | None = None
    provider: str = "vance_native_guarded"  # explicitly NOT OpenClaw


def is_supported() -> bool:
    return sys.platform == "win32"


def _resolve_notepad() -> Path | None:
    """Resolve the real notepad.exe — fixed, never a caller-supplied path."""
    candidates = [
        Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "notepad.exe",
        Path(os.environ.get("SystemRoot", r"C:\Windows")) / "notepad.exe",
    ]
    for c in candidates:
        if c.is_file():
            return c
    return None


def open_notepad_with_text(text: str | None) -> DesktopResult:
    """Open Notepad. If `text` is given, write it to a Vance temp file and
    open THAT file so the text is deterministically visible. The launched
    process is always the resolved system notepad.exe with at most one
    argument: our own temp file path. No shell, no command injection.
    """
    if not is_supported():
        return DesktopResult(False, f"native desktop unsupported on {sys.platform}")
    notepad = _resolve_notepad()
    if notepad is None:
        return DesktopResult(False, "notepad.exe not found on this host")

    args: list[str] = [str(notepad)]
    file_path: str | None = None
    if text is not None:
        clipped = text[:_MAX_TEXT]
        try:
            _VANCE_TMP.mkdir(parents=True, exist_ok=True)
            fname = f"vance-plan-{int(time.time())}.txt"
            fpath = _VANCE_TMP / fname
            fpath.write_text(clipped, encoding="utf-8")
            file_path = str(fpath)
            args.append(file_path)
        except OSError as exc:
            return DesktopResult(False, f"could not write plan file: {type(exc).__name__}")

    try:
        # List args (no shell), fixed binary. Detached so it does not block.
        proc = subprocess.Popen(  # noqa: S603 — fixed binary, no shell, our temp arg only
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
        )
    except Exception as exc:  # noqa: BLE001
        return DesktopResult(False, f"failed to launch notepad: {type(exc).__name__}")

    # Windows 11's System32 notepad.exe is a thin launcher that hands off
    # to the packaged Microsoft.WindowsNotepad app (process "Notepad.exe")
    # and then exits — so verification must (a) be case-insensitive,
    # (b) not require the exact System32 image, and (c) retry briefly while
    # the packaged app starts.
    deadline = time.time() + 6.0
    running = False
    while time.time() < deadline:
        if notepad_running():
            running = True
            break
        time.sleep(0.4)
    if not running:
        return DesktopResult(False, "notepad launched but no Notepad process appeared",
                             pid=proc.pid, file=file_path)
    return DesktopResult(True, "notepad opened" + (" with plan text" if file_path else ""),
                         pid=proc.pid, file=file_path)


def notepad_running() -> bool:
    """True if any Notepad process is present (case-insensitive, packaged
    or classic). Uses PowerShell Get-Process — fixed query, no shell, no
    caller input. Detection only; never starts/stops anything."""
    if not is_supported():
        return False
    try:
        out = subprocess.run(  # noqa: S603,S607 — fixed query, no shell, no caller input
            ["powershell", "-NoProfile", "-Command",
             "if (Get-Process -Name notepad -ErrorAction SilentlyContinue) "
             "{ 'YES' } else { 'NO' }"],
            capture_output=True, text=True, timeout=10, check=False,
        )
        if "YES" in (out.stdout or ""):
            return True
        # Fallback: plain tasklist, case-insensitive contains.
        t = subprocess.run(  # noqa: S603,S607
            ["tasklist", "/NH"],
            capture_output=True, text=True, timeout=8, check=False,
        )
        return "notepad.exe" in (t.stdout or "").lower()
    except Exception:  # noqa: BLE001
        return False


# ---------------------------------------------------------------------------
# Curated "open app" launcher (product path, still honest-by-construction).
#
# This is NOT a shell and NOT an arbitrary-command entry point. It launches
# ONLY apps from a fixed allowlist, each mapped to a known-safe launch target
# (a registered URI scheme or a System-resolved executable name) plus the
# process name(s) used to VERIFY the launch actually happened. The user's free
# text is used ONLY to MATCH an allowlist entry — it is never passed to a shell
# as a command. Success is reported ONLY if the app's process is observed.
# ---------------------------------------------------------------------------


@dataclass
class AppSpec:
    key: str                      # canonical id
    label: str                    # human label for receipts ("Spotify")
    targets: tuple[str, ...]      # launch targets tried in order (uri or exe)
    proc_names: tuple[str, ...]   # process names that confirm it's running


_SAFE_APPS: tuple[AppSpec, ...] = (
    AppSpec("spotify", "Spotify", ("spotify:", "spotify"), ("Spotify",)),
    AppSpec("chrome", "Google Chrome", ("chrome",), ("chrome",)),
    AppSpec("edge", "Microsoft Edge", ("msedge",), ("msedge",)),
    AppSpec("firefox", "Firefox", ("firefox",), ("firefox",)),
    AppSpec("notepad", "Notepad", ("notepad",), ("notepad", "Notepad")),
    AppSpec("calculator", "Calculator", ("calc",), ("CalculatorApp", "Calculator")),
    AppSpec("explorer", "File Explorer", ("explorer",), ("explorer",)),
    AppSpec("vscode", "VS Code", ("code",), ("Code",)),
    AppSpec("discord", "Discord", ("discord:", "discord"), ("Discord",)),
    AppSpec("steam", "Steam", ("steam:", "steam"), ("steam",)),
    AppSpec("settings", "Settings", ("ms-settings:",), ("SystemSettings",)),
    AppSpec("taskmanager", "Task Manager", ("taskmgr",), ("Taskmgr",)),
    AppSpec("word", "Word", ("winword",), ("WINWORD",)),
    AppSpec("excel", "Excel", ("excel",), ("EXCEL",)),
    AppSpec("powerpoint", "PowerPoint", ("powerpnt",), ("POWERPNT",)),
    AppSpec("outlook", "Outlook", ("outlook",), ("OUTLOOK", "olk")),
)

# free-text alias → canonical key
_APP_ALIASES: dict[str, str] = {
    "spotify": "spotify",
    "chrome": "chrome", "google chrome": "chrome",
    "edge": "edge", "microsoft edge": "edge", "msedge": "edge",
    "firefox": "firefox", "mozilla firefox": "firefox",
    "notepad": "notepad",
    "calculator": "calculator", "calc": "calculator",
    "explorer": "explorer", "file explorer": "explorer", "files": "explorer",
    "vscode": "vscode", "vs code": "vscode", "code": "vscode",
    "visual studio code": "vscode",
    "discord": "discord",
    "steam": "steam",
    "settings": "settings",
    "task manager": "taskmanager", "taskmanager": "taskmanager", "task mgr": "taskmanager",
    "word": "word", "microsoft word": "word", "ms word": "word",
    "excel": "excel", "microsoft excel": "excel", "ms excel": "excel",
    "powerpoint": "powerpoint", "microsoft powerpoint": "powerpoint", "ppt": "powerpoint",
    "outlook": "outlook", "microsoft outlook": "outlook",
}

_APP_BY_KEY = {a.key: a for a in _SAFE_APPS}
_APP_FILLER = ("my ", "the ", "a ", "an ", "up ")

# Defense-in-depth: launch targets + process names are fixed allowlist literals,
# but validate their charset so no future edit can smuggle shell/PowerShell
# metacharacters into a command string.
_SAFE_TARGET = re.compile(r"^[A-Za-z0-9:._\- ]+$")
_SAFE_PROCNAME = re.compile(r"^[A-Za-z0-9_.\-]+$")


def supported_apps() -> list[str]:
    """Human labels of every app the native launcher can open."""
    return [a.label for a in _SAFE_APPS]


def resolve_app(query: str | None) -> AppSpec | None:
    """Map free text like 'my spotify' to a known AppSpec, or None. Matching
    ONLY — never executes. Strips polite filler + trailing punctuation."""
    if not query:
        return None
    q = query.strip().lower().strip(" .!?\"'")
    changed = True
    while changed:
        changed = False
        for f in _APP_FILLER:
            if q.startswith(f):
                q = q[len(f):].strip()
                changed = True
    # strip trailing politeness / filler ("chrome please", "spotify app")
    _trail = ("please", "now", "for me", "pls", "thanks", "thank you",
              "app", "application", "browser")
    changed = True
    while changed:
        changed = False
        for t in _trail:
            if q.endswith(" " + t):
                q = q[: -(len(t) + 1)].strip()
                changed = True
    if not q:
        return None
    key = _APP_ALIASES.get(q)
    if key is None:
        toks = q.split()
        if toks:
            key = _APP_ALIASES.get(toks[-1])  # last-token fallback
    return _APP_BY_KEY.get(key) if key else None


def proc_running(names: tuple[str, ...]) -> bool:
    """True if any process whose name matches one of `names` is present
    (case-insensitive). Fixed query, no shell, no caller input beyond the
    allowlisted process names. Detection only — never starts/stops anything."""
    if not is_supported() or not names:
        return False
    safe = [n for n in names if _SAFE_PROCNAME.match(n)]
    if not safe:
        return False
    try:
        name_list = ",".join(safe)
        out = subprocess.run(  # noqa: S603,S607 — fixed query over allowlisted names
            ["powershell", "-NoProfile", "-Command",
             f"if (Get-Process -Name {name_list} -ErrorAction SilentlyContinue) "
             "{ 'YES' } else { 'NO' }"],
            capture_output=True, text=True, timeout=10, check=False,
        )
        if "YES" in (out.stdout or ""):
            return True
        t = subprocess.run(  # noqa: S603,S607
            ["tasklist", "/NH"], capture_output=True, text=True, timeout=8, check=False,
        )
        low = (t.stdout or "").lower()
        return any(f"{n.lower()}.exe" in low for n in names)
    except Exception:  # noqa: BLE001
        return False


def open_app(spec: AppSpec) -> DesktopResult:
    """Launch an allowlisted app via a known target (URI scheme or App-Paths-
    resolved exe), then VERIFY its process appears. Honest: ok=True only if the
    app is observed running. Targets come ONLY from the fixed `_SAFE_APPS`
    allowlist and are charset-validated. Primary launch is `os.startfile`
    (Win32 ShellExecute — no shell); cmd's `start` builtin is a fallback for the
    rare bare-exe ShellExecute miss. No user text is ever executed as a command."""
    if not is_supported():
        return DesktopResult(False, f"native desktop unsupported on {sys.platform}")
    if proc_running(spec.proc_names):
        return DesktopResult(True, f"{spec.label} already open")

    last_err = "no launch target succeeded"
    pid: int | None = None
    for target in spec.targets:
        if not _SAFE_TARGET.match(target):
            last_err = "target failed allowlist validation"
            continue
        launched = False
        try:
            os.startfile(target)  # type: ignore[attr-defined]  # noqa: S606 — ShellExecute, fixed allowlist literal, no shell
            launched = True
        except OSError:
            try:
                proc = subprocess.Popen(  # noqa: S603 — cmd start builtin, validated allowlist literal
                    ["cmd", "/c", "start", "", target],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
                )
                pid = proc.pid
                launched = True
            except Exception as exc:  # noqa: BLE001
                last_err = f"launch failed: {type(exc).__name__}"
        if not launched:
            continue
        deadline = time.time() + 8.0
        while time.time() < deadline:
            if proc_running(spec.proc_names):
                return DesktopResult(True, f"{spec.label} opened", pid=pid)
            time.sleep(0.5)
        last_err = f"{spec.label} launch issued but process not observed (installed?)"
    return DesktopResult(False, f"could not open {spec.label}: {last_err}", pid=pid)
