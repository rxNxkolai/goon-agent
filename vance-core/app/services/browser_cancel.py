"""Cooperative cancellation for in-flight browser runs.

A browser run executes in a worker thread driving an MCP child process. To
cancel it promptly we (a) set a cooperative flag the run loop checks between
steps, and (b) kill the child process tree directly via the shared `holder`
(the same handle the timeout guard uses). The HTTP cancel route signals this
registry; the run reports a HONEST `cancelled` status (never success).
"""

from __future__ import annotations

import contextlib
import threading
from typing import Any

from app.services.browser_mcp_runner import _kill_tree


class BrowserCancelToken:
    """One in-flight browser run's cancel handle."""

    def __init__(self, task_id: str) -> None:
        self.task_id = task_id
        self._event = threading.Event()
        # Receives {"proc": Popen} from the runner immediately after spawn so
        # cancel() can kill the child tree without waiting for OS reaping.
        self.holder: dict[str, Any] = {}

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def cancel(self) -> bool:
        """Set the flag and kill the child tree if one is running. Returns
        True if a child process was actually killed."""
        self._event.set()
        proc = self.holder.get("proc")
        if proc is not None:
            with contextlib.suppress(Exception):
                _kill_tree(proc)
            return True
        return False


class BrowserCancelRegistry:
    def __init__(self) -> None:
        self._tokens: dict[str, BrowserCancelToken] = {}
        self._lock = threading.Lock()

    def register(self, task_id: str) -> BrowserCancelToken:
        with self._lock:
            tok = BrowserCancelToken(task_id)
            self._tokens[task_id] = tok
            return tok

    def get(self, task_id: str) -> BrowserCancelToken | None:
        with self._lock:
            return self._tokens.get(task_id)

    def is_cancelled(self, task_id: str) -> bool:
        tok = self.get(task_id)
        return bool(tok and tok.cancelled)

    def cancel(self, task_id: str) -> dict[str, Any]:
        """Cancel an in-flight browser run if one is registered for this task.
        Idempotent; honest about whether anything was running."""
        tok = self.get(task_id)
        if tok is None:
            return {"found": False, "killed": False}
        killed = tok.cancel()
        return {"found": True, "killed": killed}

    def release(self, task_id: str) -> None:
        with self._lock:
            self._tokens.pop(task_id, None)

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {"active_browser_runs": len(self._tokens)}


BROWSER_CANCEL = BrowserCancelRegistry()
