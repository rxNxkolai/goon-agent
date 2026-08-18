"""Nightshift dispatch — scoped automations run through the REAL task engine.

This is the single shared runner behind scheduler_live and triggers when an
automation carries an AutonomyScope grant (and VANCE_AUTONOMY_SCOPES_ENABLED
is on). It converts an automation fire into an ordinary engine task with the
scope stamped on task metadata, so every existing gate still applies in order:
payment hard-block, risk classification, Governor scope decision, privacy
routing, per-task budget. The two-outcome invariant lives downstream: a
dispatched task ends in a receipt or parks awaiting approval, never silence.

Honesty rules here:
  * The kill switch (autonomy_killswitch) stops ALL scoped dispatch first.
  * A per-automation daily fire cap (scope.max_runs_per_day) is enforced from
    the persisted ledger, and a time window outside its hours never fires.
  * Every outcome, including refusals, is a content-free ledger row + receipt.
  * ``run_automation`` NEVER raises; a broken dispatch is an ``error`` receipt.

Threading note: scheduler_live and triggers poll on plain daemon threads where
no asyncio loop runs. Dispatch therefore uses the loop registered at app
startup (``register_loop``) via ``run_coroutine_threadsafe``; when called from
inside the loop (routes, tests) it uses the normal ``schedule_run`` path.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from typing import Any

log = logging.getLogger("vance-core.run_automation")

_LOOP: asyncio.AbstractEventLoop | None = None

# In-memory fallback ledger used only when the task-store db is unavailable;
# keeps caps honest within the process lifetime instead of failing open.
_RUNS_FALLBACK: list[dict[str, Any]] = []


def register_loop(loop: asyncio.AbstractEventLoop) -> None:
    """Called once at app startup so poller THREADS can dispatch coroutines."""
    global _LOOP
    _LOOP = loop


def _ensure_table(conn) -> None:
    conn.execute(
        "CREATE TABLE IF NOT EXISTS automation_runs ("
        "id TEXT PRIMARY KEY, source TEXT, source_id TEXT, task_id TEXT, "
        "status TEXT, ts REAL)")


def record_automation_run(*, source: str, source_id: str, task_id: str | None,
                          status: str, ts: float | None = None) -> dict[str, Any]:
    """Persist one automation outcome (content-free). Never raises."""
    row = {"id": f"autorun_{uuid.uuid4().hex[:12]}", "source": source,
           "source_id": source_id, "task_id": task_id, "status": status,
           "ts": float(ts if ts is not None else time.time())}
    try:
        from app.services.task_store import TASK_STORE
        conn = TASK_STORE._connection()
        if conn is None:
            _RUNS_FALLBACK.append(row)
            return row
        with TASK_STORE._lock:
            _ensure_table(conn)
            conn.execute(
                "INSERT INTO automation_runs (id, source, source_id, task_id, status, ts) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (row["id"], row["source"], row["source_id"], row["task_id"],
                 row["status"], row["ts"]))
            conn.commit()
    except Exception:  # noqa: BLE001 — ledger writes must never break a fire
        log.exception("automation run ledger write failed")
        _RUNS_FALLBACK.append(row)
    return row


def automation_runs(source_id: str | None = None, *, since_ts: float = 0.0,
                    limit: int = 200) -> list[dict[str, Any]]:
    """Read the persisted ledger (+ fallback rows), newest first. Never raises."""
    rows: list[dict[str, Any]] = []
    try:
        from app.services.task_store import TASK_STORE
        conn = TASK_STORE._connection()
        if conn is not None:
            with TASK_STORE._lock:
                _ensure_table(conn)
                if source_id:
                    cur = conn.execute(
                        "SELECT id, source, source_id, task_id, status, ts "
                        "FROM automation_runs WHERE source_id = ? AND ts >= ? "
                        "ORDER BY ts DESC LIMIT ?", (source_id, since_ts, limit))
                else:
                    cur = conn.execute(
                        "SELECT id, source, source_id, task_id, status, ts "
                        "FROM automation_runs WHERE ts >= ? "
                        "ORDER BY ts DESC LIMIT ?", (since_ts, limit))
                for r in cur.fetchall():
                    rows.append({"id": r[0], "source": r[1], "source_id": r[2],
                                 "task_id": r[3], "status": r[4], "ts": r[5]})
    except Exception:  # noqa: BLE001
        log.exception("automation run ledger read failed")
    for row in _RUNS_FALLBACK:
        if row["ts"] >= since_ts and (not source_id or row["source_id"] == source_id):
            rows.append(row)
    rows.sort(key=lambda r: r["ts"], reverse=True)
    return rows[:limit]


def _fires_today(source_id: str) -> int:
    """Count DISPATCHED fires for this automation since local midnight."""
    lt = time.localtime()
    midnight = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0,
                            lt.tm_wday, lt.tm_yday, -1))
    return sum(1 for r in automation_runs(source_id, since_ts=midnight)
               if r["status"] == "dispatched")


def _receipt(*, source: str, source_id: str, status: str, executed: bool,
             detail: str, task_id: str | None = None, **extra: Any) -> dict[str, Any]:
    return {"receipt_id": f"nsrcpt_{uuid.uuid4().hex[:12]}", "source": source,
            "source_id": source_id, "status": status, "executed": bool(executed),
            "task_id": task_id, "detail": detail, "ts": time.time(), **extra}


def _dispatch(task_id: str, request_id: str, prompt: str, user_id: str) -> str:
    """Kick the engine from loop or thread context. Returns 'ok' or a reason."""
    from app.services import task_engine
    try:
        asyncio.get_running_loop()
        task_engine.spawn_task(task_id, request_id, prompt, user_id)
        return "ok"
    except RuntimeError:
        pass  # thread context (the poller): use the registered app loop
    if _LOOP is None or _LOOP.is_closed():
        return "no_event_loop"
    fut = asyncio.run_coroutine_threadsafe(
        task_engine.run_task(task_id, request_id, prompt, user_id), _LOOP)

    def _done(f) -> None:
        # run_task never raises, so a surfaced exception or cancellation here
        # means the loop dropped the coroutine before the engine could run.
        # Log it: the task will be swept `interrupted` on the next restart.
        try:
            exc = f.exception()
            if exc is not None:
                log.error("nightshift dispatch for task %s died before the "
                          "engine handled it: %s", task_id, type(exc).__name__)
        except Exception:  # noqa: BLE001 — includes CancelledError
            log.warning("nightshift dispatch future for task %s was cancelled",
                        task_id)

    fut.add_done_callback(_done)
    return "ok"


def run_automation(*, source: str, source_id: str, name: str, prompt: str,
                   scope: dict, user_id: str = "local") -> dict[str, Any]:
    """Fire one scoped automation through the real engine. NEVER raises.

    Statuses: dispatched | paused_killswitch | over_daily_cap | outside_window
    | error. Every outcome lands in the automation_runs ledger.
    """
    try:
        from app.services.autonomy_killswitch import paused
        from app.services.autonomy_scope import scope_allows, scope_from_dict

        sc = scope_from_dict(scope or {})

        if paused():
            r = _receipt(source=source, source_id=source_id,
                         status="paused_killswitch", executed=False,
                         detail="kill switch is on, nothing fires")
            record_automation_run(source=source, source_id=source_id,
                                  task_id=None, status="paused_killswitch")
            return r

        cap = int(getattr(sc, "max_runs_per_day", 0) or 0)
        if cap <= 0 or _fires_today(source_id) >= cap:
            r = _receipt(source=source, source_id=source_id,
                         status="over_daily_cap", executed=False,
                         detail=f"daily fire cap reached ({cap}/day)")
            record_automation_run(source=source, source_id=source_id,
                                  task_id=None, status="over_daily_cap")
            return r

        # Time window: probe with a safe action; only the window can refuse it.
        ok, why = scope_allows(sc, risk_level="safe", action_type="summarize",
                               payment_related=False, send_or_delete=False)
        if not ok and why == "outside_time_window":
            r = _receipt(source=source, source_id=source_id,
                         status="outside_window", executed=False,
                         detail="outside the scope's time window")
            record_automation_run(source=source, source_id=source_id,
                                  task_id=None, status="outside_window")
            return r

        from app.schemas.tasks import BackendTask
        from app.services.task_store import TASK_STORE

        request_id = f"auto-{uuid.uuid4().hex[:12]}"
        task = BackendTask(
            title=(name or prompt or "automation")[:80],
            user_prompt=prompt,
            metadata_json={
                "request_id": request_id,
                "project_id": "personal",
                "autonomy_mode": "ASK_ALWAYS",
                "autonomy_scope": dict(scope or {}),
                "automation": {"source": source, "id": source_id,
                               "name": name or ""},
                "budget": {"max_cost_usd": float(
                    getattr(sc, "max_cost_usd_per_run", 0.10) or 0.10)},
            },
            state_json={"request_id": request_id},
        )
        TASK_STORE.create(task)
        TASK_STORE.add_step(task.id, kind="nightshift",
                            summary=f"fired by {source} '{name or source_id}'",
                            status="ok")

        sent = _dispatch(task.id, request_id, prompt, user_id)
        if sent != "ok":
            TASK_STORE.update(task.id, status="failed",
                              status_reason="dispatch_unavailable",
                              error_message=f"nightshift dispatch failed: {sent}",
                              finished_at=time.time())
            r = _receipt(source=source, source_id=source_id, status="error",
                         executed=False, task_id=task.id,
                         detail=f"dispatch failed: {sent}")
            record_automation_run(source=source, source_id=source_id,
                                  task_id=task.id, status="error")
            return r

        r = _receipt(source=source, source_id=source_id, status="dispatched",
                     executed=True, task_id=task.id,
                     detail=f"dispatched task {task.id} under scope ({sc.mode})")
        record_automation_run(source=source, source_id=source_id,
                              task_id=task.id, status="dispatched")
        return r
    except Exception as exc:  # noqa: BLE001 — a fire must never crash a loop
        log.exception("run_automation failed")
        r = _receipt(source=source, source_id=source_id, status="error",
                     executed=False, detail=f"{type(exc).__name__}")
        record_automation_run(source=source, source_id=source_id,
                              task_id=None, status="error")
        return r
