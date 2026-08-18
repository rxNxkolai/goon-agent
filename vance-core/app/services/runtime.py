"""Process-wide runtime state singleton.

Holds liveness facts that /health, /api/v3/health and /api/v3/diagnostics
report. Populated by the OpenClaw supervisor (Phase 2), task engine
(Phase 5) and cost tracker (Phase 7). Honest by default: anything not yet
wired reports its true unwired state, never a fake "ok".
"""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any


@dataclass
class OpenClawState:
    status: str = "not_started"  # not_started|starting|live|degraded|down
    port: int | None = None
    pid: int | None = None
    last_probe_ts: float = 0.0
    detail: str = "supervisor not yet started (Phase 2)"


@dataclass
class RuntimeState:
    started_at: float = field(default_factory=time.time)
    openclaw: OpenClawState = field(default_factory=OpenClawState)
    runner_running: bool = False
    runner_concurrency: int = 0
    active_task_ids: list[str] = field(default_factory=list)
    last_errors: deque = field(default_factory=lambda: deque(maxlen=20))
    last_budget_warnings: deque = field(default_factory=lambda: deque(maxlen=20))
    last_budget_exceeded: deque = field(default_factory=lambda: deque(maxlen=20))

    def record_error(self, where: str, detail: str) -> None:
        # Redacted, bounded — never store secrets/tokens here.
        self.last_errors.append({"ts": time.time(), "where": where,
                                 "detail": detail[:300]})

    def record_budget_warning(self, task_id: str, detail: str) -> None:
        self.last_budget_warnings.append({"ts": time.time(), "task_id": task_id,
                                          "detail": detail[:200]})

    def record_budget_exceeded(self, task_id: str, detail: str) -> None:
        self.last_budget_exceeded.append({"ts": time.time(), "task_id": task_id,
                                          "detail": detail[:200]})

    def telemetry_summary(self, since_seconds: int = 86400) -> dict[str, Any]:
        # Phase 7: real (ESTIMATED) aggregates from the cost tracker, in
        # the exact contract telemetry shape. Never claims exact billing.
        from app.services.cost_tracker import COST_TRACKER

        return COST_TRACKER.telemetry_summary(since_seconds)


STATE = RuntimeState()
