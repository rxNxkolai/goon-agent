"""Scheduler — local, approval-gated, DRY-RUN-ONLY scheduled tasks.

Safety posture for this sprint (deliberate): Vance can *record* a scheduled
intent and *show what would run*, but there is **no background executor** that
fires actions unattended. `dry_run` computes the plan and executes nothing; a
real run would still pass through the approval engine + task engine like any
other action. This avoids the classic "agent quietly did something at 3am"
failure mode (RESEARCH §3) until an executor is explicitly designed.

Persistence: a small JSON file (VANCE_SCHEDULE_STORE, default
app/storage/schedules.json) so dev schedules survive restart. Tests/smoke point
it at a temp file. No secrets are stored (prompts are user-authored text).
"""

from __future__ import annotations

import json
import os
import time
import uuid
from collections import deque
from dataclasses import dataclass, field, asdict
from threading import Lock


def _store_path() -> str:
    env = os.environ.get("VANCE_SCHEDULE_STORE", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "schedules.json")


# Coarse recurrence the dry-run can reason about without a cron parser.
_VALID_EVERY = {"once", "hourly", "daily", "weekly"}
_PERIOD_S = {"hourly": 3600, "daily": 86400, "weekly": 604800}


def live_enabled() -> bool:
    """Live executor master switch. OFF by default — flag-off is pure dry-run
    (no background executor), byte-identical to the prior behavior."""
    from app.config import _truthy
    return _truthy("VANCE_SCHEDULER_LIVE_ENABLED")


@dataclass
class ScheduledTask:
    name: str
    prompt: str
    every: str = "once"               # once | hourly | daily | weekly
    next_run_ts: float = 0.0
    approval_required: bool = True     # default-safe: a real run needs approval
    user_id: str = "local"
    # Governor grant (Nightshift): when set AND VANCE_AUTONOMY_SCOPES_ENABLED
    # is on, a live fire dispatches a REAL engine task under this scope instead
    # of the text-only sandbox. None (default) = legacy sandbox behavior.
    scope: dict | None = None
    id: str = field(default_factory=lambda: f"sched_{uuid.uuid4().hex[:12]}")
    created_at: float = field(default_factory=time.time)
    enabled: bool = True
    paused: bool = False               # live executor skips paused tasks
    last_run_ts: float = 0.0
    last_run_status: str = ""          # executed | deferred | blocked | skipped
    last_receipt_id: str | None = None
    run_count: int = 0

    def state(self) -> str:
        """active | paused | done — for the UI."""
        if self.paused:
            return "paused"
        if not self.enabled:
            return "done"
        return "active"

    def public(self) -> dict:
        d = asdict(self)
        d["due_in_s"] = max(0.0, round(self.next_run_ts - time.time(), 1))
        d["state"] = self.state()
        return d


class Scheduler:
    """In-memory registry with JSON persistence. Dry-run only (no executor)."""

    def __init__(self) -> None:
        self._tasks: dict[str, ScheduledTask] = {}
        self._lock = Lock()
        self._loaded = False
        self._load_error: str | None = None
        self._runs: deque[dict] = deque(maxlen=200)

    # --- persistence ----------------------------------------------------
    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        path = _store_path()
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    for raw in json.load(fh):
                        t = ScheduledTask(**raw)
                        self._tasks[t.id] = t
        except Exception as exc:  # noqa: BLE001
            self._load_error = type(exc).__name__
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump([asdict(t) for t in self._tasks.values()], fh, indent=2)
        except Exception:  # noqa: BLE001
            pass  # best-effort; dev persistence only

    # --- CRUD -----------------------------------------------------------
    def create(self, *, name: str, prompt: str, every: str = "once",
               next_run_ts: float | None = None, approval_required: bool = True,
               user_id: str = "local",
               scope: dict | None = None) -> ScheduledTask:
        if every not in _VALID_EVERY:
            raise ValueError(f"every must be one of {sorted(_VALID_EVERY)}")
        if not (name or "").strip() or not (prompt or "").strip():
            raise ValueError("name and prompt are required")
        with self._lock:
            self._ensure_loaded()
            nrt = next_run_ts if next_run_ts is not None else (
                time.time() + _PERIOD_S.get(every, 0))
            t = ScheduledTask(name=name.strip(), prompt=prompt.strip(), every=every,
                              next_run_ts=float(nrt),
                              approval_required=bool(approval_required), user_id=user_id,
                              scope=(dict(scope) if scope else None))
            self._tasks[t.id] = t
            self._persist()
            return t

    def list(self) -> list[ScheduledTask]:
        with self._lock:
            self._ensure_loaded()
            return sorted(self._tasks.values(), key=lambda t: t.next_run_ts)

    def get(self, task_id: str) -> ScheduledTask | None:
        with self._lock:
            self._ensure_loaded()
            return self._tasks.get(task_id)

    def delete(self, task_id: str) -> bool:
        with self._lock:
            self._ensure_loaded()
            existed = self._tasks.pop(task_id, None) is not None
            if existed:
                self._persist()
            return existed

    def pause(self, task_id: str, paused: bool = True) -> ScheduledTask | None:
        with self._lock:
            self._ensure_loaded()
            t = self._tasks.get(task_id)
            if t is None:
                return None
            t.paused = bool(paused)
            self._persist()
            return t

    def set_scope(self, task_id: str, scope: dict | None) -> ScheduledTask | None:
        """Replace the Governor scope grant (None removes it, reverting the
        job to the legacy text-only sandbox). Persisted."""
        with self._lock:
            self._ensure_loaded()
            t = self._tasks.get(task_id)
            if t is None:
                return None
            t.scope = dict(scope) if scope else None
            self._persist()
            return t

    # --- live-executor support (only used when the flag is on) ----------
    def due_tasks(self, *, now: float | None = None) -> list[ScheduledTask]:
        """Enabled, not-paused tasks whose next_run_ts has passed."""
        now = now or time.time()
        with self._lock:
            self._ensure_loaded()
            return [t for t in self._tasks.values()
                    if t.enabled and not t.paused and t.next_run_ts <= now]

    def advance(self, task_id: str) -> None:
        """After a fire: reschedule recurring tasks; disable a 'once' task.

        Recurring jobs are anchored off the prior ``next_run_ts`` (period-aligned,
        no drift). If the prior slot is in the past (executor was offline, or the
        task was overdue), we roll forward by whole periods until ``next_run_ts``
        is strictly in the future. This guarantees the loop can never re-fire the
        same recurring job on the next tick, and avoids a missed-tick storm
        (a job offline for N periods fires once, then resumes its cadence).
        """
        with self._lock:
            self._ensure_loaded()
            t = self._tasks.get(task_id)
            if t is None:
                return
            period = _PERIOD_S.get(t.every, 0)
            if period > 0:
                now = time.time()
                base = t.next_run_ts if t.next_run_ts > 0 else now
                nxt = base + period
                if nxt <= now:
                    # Period-align past `now` in one step (no per-period loop).
                    missed = int((now - base) // period) + 1
                    nxt = base + missed * period
                t.next_run_ts = nxt
            else:
                t.enabled = False  # 'once' is spent
            self._persist()

    def record_run(self, task_id: str, *, status: str, executed: bool,
                   receipt: dict | None = None) -> dict:
        """Record one scheduled-run outcome (in-memory ledger + task back-ref).
        Receipts carry only names/status — never secret content."""
        rec = {"schedule_id": task_id, "ts": time.time(), "status": status,
               "executed": bool(executed),
               "receipt_id": (receipt or {}).get("receipt_id"),
               "detail": (receipt or {}).get("detail", "")}
        with self._lock:
            self._ensure_loaded()
            self._runs.append(rec)
            t = self._tasks.get(task_id)
            if t is not None:
                t.last_run_ts = rec["ts"]
                t.last_run_status = status
                t.last_receipt_id = rec["receipt_id"]
                t.run_count += 1
                self._persist()
        return rec

    def runs(self, task_id: str | None = None, limit: int = 50) -> list[dict]:
        with self._lock:
            items = [r for r in self._runs
                     if task_id is None or r["schedule_id"] == task_id]
            return list(reversed(items))[:limit]

    # --- dry run (executes NOTHING) ------------------------------------
    def dry_run(self, task_id: str) -> dict | None:
        t = self.get(task_id)
        if t is None:
            return None
        return self._plan(t)

    def dry_run_next(self) -> dict | None:
        tasks = [t for t in self.list() if t.enabled]
        if not tasks:
            return None
        return self._plan(tasks[0])

    @staticmethod
    def _plan(t: ScheduledTask) -> dict:
        # The honest plan: what WOULD happen, and the guarantee that nothing did.
        return {
            "schedule_id": t.id,
            "name": t.name,
            "would_run_prompt": t.prompt,
            "every": t.every,
            "next_run_ts": t.next_run_ts,
            "due_in_s": max(0.0, round(t.next_run_ts - time.time(), 1)),
            "approval_required": t.approval_required,
            "executed": False,  # invariant: dry-run never executes
            "note": ("dry-run only — no background executor exists; a real run "
                     "would require approval before any action"),
        }

    def status(self) -> dict:
        from app.services.scheduler_live import LIVE_EXECUTOR
        with self._lock:
            self._ensure_loaded()
            active = sum(1 for t in self._tasks.values()
                         if t.enabled and not t.paused)
            paused = sum(1 for t in self._tasks.values() if t.paused)
            running = LIVE_EXECUTOR.running()
            return {
                "ok": self._load_error is None,
                "count": len(self._tasks),
                "active": active,
                "paused": paused,
                "live_enabled": live_enabled(),
                "executor_running": running,
                "executor_backend": LIVE_EXECUTOR.backend(),
                "executor_last_tick_ts": LIVE_EXECUTOR.last_tick_ts(),
                # Honest: pure dry-run UNLESS the live flag is on AND the
                # executor actually started.
                "dry_run_only": not running,
                "sandbox": ["no_payment", "no_real_sends", "no_messaging",
                            "safe_text_only", "approval_for_actions"],
                "runs_recorded": len(self._runs),
                "store": os.path.basename(_store_path()),
                "load_error": self._load_error,
            }


SCHEDULER = Scheduler()
