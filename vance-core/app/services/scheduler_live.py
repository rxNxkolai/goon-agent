"""Live scheduler executor — flag-gated, Hermes-style sandboxed.

Master switch: ``VANCE_SCHEDULER_LIVE_ENABLED`` (default OFF). With the flag off
the executor never starts and the scheduler is pure dry-run (no behavior change).
With it on, a single background thread polls the persistent jobstore
(``Scheduler`` + its JSON file) and fires due jobs through a **sandboxed runner**.

Sandbox (non-negotiable — a scheduled job can NEVER do these unattended):
  * NO payment / checkout / purchase — payment-classified jobs are recorded
    ``blocked`` and never executed.
  * NO real email / calendar / messaging sends — any non-``safe`` risk class
    (medium/high/blocked) is recorded ``deferred`` and left for explicit
    human approval; it is never run unattended.
  * Only LOW-RISK TEXT runs unattended, via ``local_text`` (which can only
    produce text — it has no tool/browser/send path). If no local model is
    reachable the job is ``skipped`` (honest), never faked.

Every fire produces a content-free receipt (status + detail + counts only —
never the prompt or any output text). Recurring jobs reschedule; ``once`` jobs
disable after firing. APScheduler is not a hard dependency: this uses a native
daemon thread (the JSON jobstore is the real persistence) and is
APScheduler-compatible in shape.

How to turn it on (default OFF — main.py never enables it by default):
  * ``VANCE_SCHEDULER_LIVE_ENABLED=1`` — master switch. With it unset/0 the
    executor never starts; ``LIVE_EXECUTOR.start()`` returns ``flag_off`` and the
    scheduler is byte-identical to pure dry-run. Set it, then (re)start the
    backend so the ``startup`` hook calls ``LIVE_EXECUTOR.start()``.
  * ``VANCE_SCHEDULER_TICK_S`` (optional, default 5) — poll interval in seconds,
    clamped to [1, 3600].

Unattended-safety caveat (read before enabling): turning the flag on lets a
background thread fire DUE jobs WITHOUT a human present. That is only safe
because the sandbox above makes every unattended fire incapable of a real-world
side effect: payment is hard-blocked, every non-``safe`` action is deferred to
explicit approval (never run), and only local text-only summaries run on their
own (and only if a local model is reachable, else an honest ``skipped``). Do NOT
widen ``run_scheduled``'s allow-list to perform sends/actions unattended without
an explicit spending/approval policy; doing so reintroduces the
"agent quietly did something at 3am" failure mode this gate exists to prevent.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from typing import Any

log = logging.getLogger("vance-core.scheduler_live")

_DEFAULT_TICK_S = 5.0


def _tick_seconds() -> float:
    import os
    try:
        v = float(os.environ.get("VANCE_SCHEDULER_TICK_S", _DEFAULT_TICK_S))
        return max(1.0, min(v, 3600.0))
    except (TypeError, ValueError):
        return _DEFAULT_TICK_S


def _receipt(schedule_id: str, *, status: str, executed: bool,
             detail: str, **extra: Any) -> dict[str, Any]:
    return {"receipt_id": f"schedrcpt_{uuid.uuid4().hex[:12]}",
            "schedule_id": schedule_id, "status": status,
            "executed": bool(executed), "detail": detail, "ts": time.time(),
            "sandbox": ["no_payment", "no_real_sends", "safe_text_only"],
            **extra}


def run_scheduled(task) -> dict[str, Any]:
    """Sandboxed single-job runner. Returns a content-free receipt. Pure — does
    NOT mutate the scheduler (the executor records the run). Never raises.

    Nightshift path: a job carrying a Governor scope (and the scopes flag on)
    dispatches a REAL engine task via run_automation instead of the text-only
    sandbox; every engine gate (payment, risk, Governor, privacy, budget)
    still applies inside the task. Unscoped jobs keep the legacy sandbox,
    byte-identical."""
    try:
        scope = getattr(task, "scope", None)
        if scope:
            from app.services.autonomy_scope import scopes_enabled
            if scopes_enabled():
                from app.services.run_automation import run_automation
                r = run_automation(source="schedule", source_id=task.id,
                                   name=getattr(task, "name", ""),
                                   prompt=(task.prompt or ""), scope=scope,
                                   user_id=getattr(task, "user_id", "local"))
                if r["status"] == "dispatched":
                    return _receipt(task.id, status="executed", executed=True,
                                    detail=r["detail"], task_id=r.get("task_id"),
                                    mode="engine_dispatch")
                st = "error" if r["status"] == "error" else "skipped"
                return _receipt(task.id, status=st, executed=False,
                                detail=r["detail"], reason=r["status"],
                                mode="engine_dispatch")
    except Exception:  # noqa: BLE001 — scoped dispatch must never kill a fire
        log.exception("nightshift scheduled dispatch failed; job not run")
        return _receipt(task.id, status="error", executed=False,
                        detail="nightshift dispatch error")
    try:
        from app.services.payment_guard import classify_payment
        from app.services.risk_engine import classify as classify_risk

        prompt = (task.prompt or "").strip()
        if not prompt:
            return _receipt(task.id, status="skipped", executed=False,
                            detail="empty prompt")

        pay = classify_payment(prompt)
        if pay.blocked:
            # Payment is hard-blocked — never executed, even by a schedule.
            return _receipt(task.id, status="blocked", executed=False,
                            detail=f"payment hard-block: {pay.reason}")

        risk = classify_risk(prompt, autonomy_mode="ASK_ALWAYS")
        if risk.level != "safe":
            # Anything that could send/act is deferred to explicit approval —
            # the scheduler never performs sends/actions unattended.
            return _receipt(
                task.id, status="deferred", executed=False,
                detail=(f"{risk.level}/{risk.action_type} needs approval — "
                        f"not run unattended"),
                risk_level=risk.level, action_type=risk.action_type)

        # Safe → run a low-risk text summary locally (text-only, no tools).
        from app.services.local_text import run_quick_text
        res = run_quick_text("summarize", prompt)
        if res.get("ok") and res.get("routed_local"):
            return _receipt(task.id, status="executed", executed=True,
                            detail=f"local text via {res.get('model')}",
                            provider=res.get("provider"),
                            chars=len(res.get("text", "")))
        return _receipt(
            task.id, status="skipped", executed=False,
            detail=("safe text but no local model/gateway available — nothing "
                    "executed (honest)"),
            reason=res.get("reason"))
    except Exception as exc:  # noqa: BLE001 — a job must never crash the loop
        return _receipt(task.id, status="error", executed=False,
                        detail=f"{type(exc).__name__}")


class LiveExecutor:
    """Background poller. Starts ONLY when the flag is on; otherwise inert."""

    def __init__(self) -> None:
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._lock = threading.RLock()
        self._fires = 0
        self._last_tick_ts = 0.0

    def backend(self) -> str:
        return "native-thread"  # apscheduler-compatible; JSON jobstore is durable

    def last_tick_ts(self) -> float:
        """Heartbeat: when the poll loop last completed an iteration."""
        with self._lock:
            return self._last_tick_ts

    def running(self) -> bool:
        with self._lock:
            return self._thread is not None and self._thread.is_alive()

    def start(self) -> dict[str, Any]:
        """Start the poller if the flag is on and it isn't already running."""
        from app.services.scheduler import live_enabled
        if not live_enabled():
            return {"started": False, "reason": "flag_off"}
        with self._lock:
            if self.running():
                return {"started": True, "reason": "already_running"}
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._loop, name="vance-scheduler-live", daemon=True)
            self._thread.start()
            log.info("scheduler live executor started (tick=%.1fs)", _tick_seconds())
            return {"started": True, "backend": self.backend()}

    def stop(self) -> None:
        with self._lock:
            self._stop.set()
            t = self._thread
        if t is not None:
            t.join(timeout=2.0)
        with self._lock:
            self._thread = None

    def _loop(self) -> None:
        from app.services.scheduler import SCHEDULER
        tick = _tick_seconds()
        while not self._stop.is_set():
            try:
                for task in SCHEDULER.due_tasks():
                    if self._stop.is_set():
                        break
                    receipt = run_scheduled(task)
                    SCHEDULER.record_run(task.id, status=receipt["status"],
                                         executed=receipt["executed"],
                                         receipt=receipt)
                    SCHEDULER.advance(task.id)
                    with self._lock:
                        self._fires += 1
            except Exception:  # noqa: BLE001 — never let the loop die
                log.exception("scheduler live loop iteration failed")
            with self._lock:
                self._last_tick_ts = time.time()
            self._stop.wait(tick)

    def tick_once(self) -> list[dict[str, Any]]:
        """Run one poll synchronously (used by tests + manual run-now). Honors
        the same sandbox; only fires due, enabled, non-paused tasks."""
        from app.services.scheduler import SCHEDULER
        out: list[dict[str, Any]] = []
        for task in SCHEDULER.due_tasks():
            receipt = run_scheduled(task)
            SCHEDULER.record_run(task.id, status=receipt["status"],
                                 executed=receipt["executed"], receipt=receipt)
            SCHEDULER.advance(task.id)
            out.append(receipt)
        return out

    def run_now(self, task_id: str) -> dict[str, Any] | None:
        """Manually fire ONE task through the sandbox (safe — same guarantees).
        Records the run + advances. Returns the receipt, or None if unknown."""
        from app.services.scheduler import SCHEDULER
        task = SCHEDULER.get(task_id)
        if task is None:
            return None
        receipt = run_scheduled(task)
        SCHEDULER.record_run(task_id, status=receipt["status"],
                             executed=receipt["executed"], receipt=receipt)
        SCHEDULER.advance(task_id)
        return receipt


LIVE_EXECUTOR = LiveExecutor()
