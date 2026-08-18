"""Autonomy kill switch: one process-wide pause for every unattended run.

pause_all() flips a single persisted flag that the unattended layer
(Nightshift's run_automation) checks before dispatching any scheduled or
triggered work. Manual chat tasks are NOT gated here: the switch stops
unattended autonomy only.

State lives in a tiny JSON file (env VANCE_AUTONOMY_PAUSE_FILE, default
app/storage/autonomy_pause.json) and is read fresh on every call, so it
survives restarts and module reloads and an external edit takes effect
immediately. Persistence is best-effort: a failed write never raises, and
pause_all/resume_all return the state actually read back from disk, so a
caller always sees the truth, never a fake success.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
import time

logger = logging.getLogger("vance.autonomy_killswitch")

_LOCK = threading.RLock()
_DEFAULT_STATE = {"paused": False, "reason": "", "since_ts": None}


def _pause_file() -> str:
    override = os.environ.get("VANCE_AUTONOMY_PAUSE_FILE", "").strip()
    if override:
        return override
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "autonomy_pause.json")


def _read_state() -> dict:
    path = _pause_file()
    try:
        with open(path, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return dict(_DEFAULT_STATE)
    except Exception as exc:
        logger.warning("kill switch state unreadable (%s); treating as not paused", exc)
        return dict(_DEFAULT_STATE)
    if not isinstance(raw, dict):
        return dict(_DEFAULT_STATE)
    since = raw.get("since_ts")
    return {
        "paused": bool(raw.get("paused", False)),
        "reason": str(raw.get("reason") or ""),
        "since_ts": float(since) if isinstance(since, (int, float)) else None,
    }


def _write_state(state: dict) -> None:
    """Atomic best-effort write: temp file in the target dir, then replace.
    A failure is logged and swallowed; the read-back in the public helpers
    reports the real resulting state."""
    path = _pause_file()
    try:
        directory = os.path.dirname(path) or "."
        os.makedirs(directory, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".autonomy_pause.", suffix=".tmp",
                                   dir=directory)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(state, fh)
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass
    except Exception as exc:
        logger.error("kill switch state write failed: %s", exc)


def paused() -> bool:
    """True when the unattended-autonomy layer is paused."""
    with _LOCK:
        return bool(_read_state()["paused"])


def pause_all(reason: str) -> dict:
    """Pause every unattended run. Returns the persisted state, read back
    from disk, so a failed write honestly reports paused=False."""
    with _LOCK:
        _write_state({"paused": True, "reason": str(reason or "manual"),
                      "since_ts": time.time()})
        return _read_state()


def resume_all() -> dict:
    """Lift the pause. Returns the persisted state."""
    with _LOCK:
        _write_state(dict(_DEFAULT_STATE))
        return _read_state()


def status() -> dict:
    """Current kill switch state: {paused, reason, since_ts}."""
    with _LOCK:
        return _read_state()
