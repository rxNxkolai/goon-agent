"""Vance task <-> OpenClaw session key mapping.

OpenClaw scopes tool runs by `sessionKey`. Vance owns its own task IDs;
this maps a Vance task to a stable, namespaced OpenClaw session so a
multi-step task reuses one OpenClaw session (transcript/cost continuity)
and parallel tasks stay isolated. Pure in-memory; durable persistence is
deferred (task_store owns durability later).
"""

from __future__ import annotations

import threading

_PREFIX = "vance"


class SessionMapper:
    def __init__(self) -> None:
        self._by_task: dict[str, str] = {}
        self._openclaw: dict[str, str] = {}   # task_id -> openclaw session key
        self._oc_reverse: dict[str, str] = {}  # openclaw key -> task_id
        self._lock = threading.Lock()

    def session_for(self, task_id: str, project_id: str = "personal") -> str:
        with self._lock:
            key = self._by_task.get(task_id)
            if key is None:
                key = f"{_PREFIX}:{project_id}:{task_id}"
                self._by_task[task_id] = key
            return key

    def task_for(self, session_key: str) -> str | None:
        with self._lock:
            for tid, sk in self._by_task.items():
                if sk == session_key:
                    return tid
        return None

    # --- OpenClaw agent-loop session binding -------------------------------
    def bind_openclaw(self, task_id: str, openclaw_key: str) -> None:
        with self._lock:
            self._openclaw[task_id] = openclaw_key
            self._oc_reverse[openclaw_key] = task_id

    def openclaw_key_for(self, task_id: str) -> str | None:
        with self._lock:
            return self._openclaw.get(task_id)

    def task_for_openclaw(self, openclaw_key: str) -> str | None:
        with self._lock:
            return self._oc_reverse.get(openclaw_key)

    def active_openclaw(self) -> int:
        with self._lock:
            return len(self._openclaw)

    def forget(self, task_id: str) -> None:
        with self._lock:
            self._by_task.pop(task_id, None)
            ock = self._openclaw.pop(task_id, None)
            if ock:
                self._oc_reverse.pop(ock, None)

    def count(self) -> int:
        with self._lock:
            return len(self._by_task)


SESSION_MAPPER = SessionMapper()
