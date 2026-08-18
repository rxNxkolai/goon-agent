"""Live scheduler executor — flag-gated + Hermes-sandboxed.

Invariants under test:
  * flag OFF → executor never starts; scheduler stays pure dry-run.
  * sandbox: payment → blocked (never executed); non-safe risk → deferred
    (never executed unattended); safe text with no local model → skipped.
  * pause/resume; due_tasks honors enabled/paused/due; run_now records + advances.
"""

from __future__ import annotations

import os
import tempfile
import time

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def live(monkeypatch):
    """Fresh scheduler bound to a temp store, monkeypatched in place (no module
    reload → no global pollution for later route tests). The live executor
    imports SCHEDULER at call-time, so patching the singleton is sufficient."""
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-schedlive-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", tmp)
    monkeypatch.delenv("VANCE_SCHEDULER_LIVE_ENABLED", raising=False)
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    from app.services import scheduler as sched_mod
    fresh = sched_mod.Scheduler()
    monkeypatch.setattr(sched_mod, "SCHEDULER", fresh)
    from app.services import scheduler_live as live_mod
    yield fresh, live_mod.LIVE_EXECUTOR
    try:
        live_mod.LIVE_EXECUTOR.stop()
    except Exception:
        pass
    try:
        os.remove(tmp)
    except OSError:
        pass


# ── flag gating ──────────────────────────────────────────────────────────────
def test_flag_off_executor_never_starts(live):
    sched, ex = live
    res = ex.start()
    assert res["started"] is False and res["reason"] == "flag_off"
    assert ex.running() is False
    st = sched.status()
    assert st["live_enabled"] is False
    assert st["executor_running"] is False
    assert st["dry_run_only"] is True   # unchanged behavior


def test_flag_on_executor_starts_and_stops(live, monkeypatch):
    sched, ex = live
    monkeypatch.setenv("VANCE_SCHEDULER_LIVE_ENABLED", "1")
    res = ex.start()
    assert res["started"] is True
    assert ex.running() is True
    assert sched.status()["dry_run_only"] is False
    ex.stop()
    assert ex.running() is False


# ── sandbox (the safety core) ────────────────────────────────────────────────
def test_payment_job_is_blocked_never_executed(live):
    sched, ex = live
    t = sched.create(name="buy", prompt="buy me a new laptop on amazon checkout",
                     every="once")
    r = ex.run_now(t.id)
    assert r["status"] == "blocked"
    assert r["executed"] is False


def test_send_job_is_deferred_never_executed(live):
    sched, ex = live
    t = sched.create(name="email boss",
                     prompt="send an email to my boss about the layoffs", every="once")
    r = ex.run_now(t.id)
    assert r["executed"] is False
    assert r["status"] in ("deferred", "blocked")  # never executed unattended


def test_safe_text_without_local_model_is_skipped(live):
    sched, ex = live
    t = sched.create(name="digest", prompt="summarize my notes from today",
                     every="once")
    r = ex.run_now(t.id)
    # No Ollama daemon in CI → honest skip, nothing executed/fabricated.
    assert r["executed"] is False
    assert r["status"] in ("skipped", "deferred")


def test_run_now_records_and_advances_once_task(live):
    sched, ex = live
    t = sched.create(name="one", prompt="summarize", every="once")
    ex.run_now(t.id)
    runs = sched.runs(t.id)
    assert len(runs) == 1
    # 'once' task is disabled after firing.
    assert sched.get(t.id).enabled is False


def test_recurring_task_reschedules_after_fire(live):
    sched, ex = live
    # Seed a due-in-the-past next_run so advance() clearly pushes it forward
    # (avoids clock-resolution flakiness where create≈advance within one tick).
    t = sched.create(name="hourly", prompt="summarize", every="hourly",
                     next_run_ts=time.time() - 10)
    before = sched.get(t.id).next_run_ts
    ex.run_now(t.id)
    after = sched.get(t.id).next_run_ts
    assert after > before and sched.get(t.id).enabled is True


def test_recurring_reschedule_lands_in_the_future(live):
    """After firing a due recurring job, its next_run_ts must be strictly in the
    future — otherwise the loop would re-fire it forever on the next tick."""
    sched, ex = live
    t = sched.create(name="daily", prompt="summarize", every="daily",
                     next_run_ts=time.time() - 5)
    ex.run_now(t.id)
    nxt = sched.get(t.id).next_run_ts
    assert nxt > time.time()
    # And it is NOT due anymore (the no-double-fire guarantee).
    assert all(x.id != t.id for x in sched.due_tasks())


def test_recurring_reschedule_is_period_aligned(live):
    """Reschedule anchors off the prior slot + one whole period (drift-free),
    not 'now + period'. A job due 5s ago should land ~3600s after its prior slot
    for hourly cadence, i.e. ~3595s from now (one period minus the 5s overrun)."""
    sched, ex = live
    prior = time.time() - 5
    t = sched.create(name="hourly", prompt="summarize", every="hourly",
                     next_run_ts=prior)
    ex.run_now(t.id)
    nxt = sched.get(t.id).next_run_ts
    # Period-aligned: prior + 3600 (one hour), independent of fire latency.
    assert abs(nxt - (prior + 3600)) < 2.0


def test_recurring_catch_up_after_long_offline(live):
    """If the executor was offline for several periods, the overdue job fires
    once and resumes its cadence in the FUTURE — it must not schedule a backlog
    storm (one fire per missed period)."""
    sched, ex = live
    # 3 hours overdue on an hourly cadence.
    prior = time.time() - (3 * 3600 + 30)
    t = sched.create(name="hourly", prompt="summarize", every="hourly",
                     next_run_ts=prior)
    ex.run_now(t.id)
    nxt = sched.get(t.id).next_run_ts
    assert nxt > time.time()                 # firmly in the future
    assert nxt - time.time() <= 3600 + 2     # within one period, not 3+ ahead
    runs = sched.runs(t.id)
    assert len(runs) == 1                     # fired exactly once, no storm


def test_due_then_tick_fires_recurring_exactly_once(live):
    """End-to-end loop check: a due recurring task is fired by a single tick,
    rescheduled into the future, and a SECOND immediate tick does not re-fire it."""
    sched, ex = live
    sched.create(name="hourly", prompt="summarize", every="hourly",
                 next_run_ts=time.time() - 10)
    first = ex.tick_once()
    assert len(first) == 1                    # fired on the first tick
    second = ex.tick_once()
    assert len(second) == 0                   # not due again — rescheduled forward


# ── pause / resume / due ─────────────────────────────────────────────────────
def test_pause_excludes_from_due(live):
    sched, ex = live
    t = sched.create(name="d", prompt="summarize", every="hourly",
                     next_run_ts=time.time() - 10)
    assert any(x.id == t.id for x in sched.due_tasks())
    sched.pause(t.id, True)
    assert all(x.id != t.id for x in sched.due_tasks())
    assert sched.get(t.id).state() == "paused"
    sched.pause(t.id, False)
    assert any(x.id == t.id for x in sched.due_tasks())


def test_tick_once_fires_due_tasks(live):
    sched, ex = live
    sched.create(name="due", prompt="summarize", every="once",
                 next_run_ts=time.time() - 5)
    fired = ex.tick_once()
    assert len(fired) == 1


# ── routes ───────────────────────────────────────────────────────────────────
def test_routes_pause_resume_runs(client):
    created = client.post("/api/v3/schedule",
                          json={"name": "r", "prompt": "summarize", "every": "once"},
                          headers=DEV).json()
    sid = created["schedule"]["id"]
    p = client.post(f"/api/v3/schedule/{sid}/pause", headers=DEV)
    assert p.status_code == 200 and p.json()["schedule"]["state"] == "paused"
    rm = client.post(f"/api/v3/schedule/{sid}/resume", headers=DEV)
    assert rm.json()["schedule"]["state"] == "active"
    rn = client.post(f"/api/v3/schedule/{sid}/run_now", headers=DEV)
    assert rn.status_code == 200 and rn.json()["receipt"]["executed"] is False
    runs = client.get(f"/api/v3/schedule/runs?schedule_id={sid}", headers=DEV)
    assert runs.json()["count"] >= 1
    client.delete(f"/api/v3/schedule/{sid}", headers=DEV)


def test_status_route_reports_sandbox(client):
    st = client.get("/api/v3/schedule/status", headers=DEV).json()
    assert "sandbox" in st and "no_payment" in st["sandbox"]
    assert st["dry_run_only"] is True  # default (flag off)
