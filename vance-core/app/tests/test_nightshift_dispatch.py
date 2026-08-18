"""Nightshift dispatch — scoped automations run through the REAL engine.

Covers run_automation's refusal ladder (kill switch, daily cap, window), the
happy dispatch path (real task + scope stamped on metadata + ledger row), the
scheduler_live/trigger routing seam (scoped fires go to run_automation, legacy
unscoped fires stay byte-identical), and backward compat for old persisted
JSON without the scope field.
"""

from __future__ import annotations

import importlib
import json
import os
import time

import pytest

import app.services.task_store as _task_store_module

_ORIGINAL_STORE = _task_store_module.TASK_STORE

_SCOPE = {
    "mode": "scoped_autonomy",
    "action_allowlist": ["summarize", "read"],
    "max_cost_usd_per_run": 0.25,
    "max_runs_per_day": 5,
}


@pytest.fixture(autouse=True)
def _restore_global_store():
    yield
    ts = importlib.import_module("app.services.task_store")
    if ts.TASK_STORE is not _ORIGINAL_STORE:
        try:
            ts.TASK_STORE._close()
        except Exception:  # noqa: BLE001 — best-effort handle release
            pass
        ts.TASK_STORE = _ORIGINAL_STORE
    os.environ.pop("VANCE_TASK_STORE_DB", None)


def _fresh_store(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_TASK_STORE_DB", str(tmp_path / "tasks.db"))
    import app.services.task_store as ts
    importlib.reload(ts)
    return ts


def _ra():
    from app.services import run_automation
    return run_automation


# --- run_automation refusal ladder --------------------------------------


def test_killswitch_blocks_dispatch(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE",
                       str(tmp_path / "pause.json"))
    from app.services import autonomy_killswitch as ks
    ks.pause_all("test")
    try:
        r = _ra().run_automation(source="schedule", source_id="s1",
                                 name="job", prompt="summarize my notes",
                                 scope=_SCOPE)
        assert r["status"] == "paused_killswitch"
        assert r["executed"] is False and r["task_id"] is None
        assert ts.TASK_STORE.list() == []
    finally:
        ks.resume_all()


def test_daily_cap_refuses(tmp_path, monkeypatch):
    _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE",
                       str(tmp_path / "pause.json"))
    ra = _ra()
    for _ in range(5):
        ra.record_automation_run(source="schedule", source_id="s_cap",
                                 task_id="t", status="dispatched")
    r = ra.run_automation(source="schedule", source_id="s_cap", name="job",
                          prompt="summarize my notes", scope=_SCOPE)
    assert r["status"] == "over_daily_cap"
    assert r["executed"] is False


def test_outside_window_refuses(tmp_path, monkeypatch):
    _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE",
                       str(tmp_path / "pause.json"))
    hour = time.localtime().tm_hour
    scope = dict(_SCOPE)
    # A 1-hour window that is guaranteed NOT to include the current hour.
    scope["window_start_hour"] = (hour + 2) % 24
    scope["window_end_hour"] = (hour + 3) % 24
    r = _ra().run_automation(source="schedule", source_id="s_win", name="job",
                             prompt="summarize my notes", scope=scope)
    assert r["status"] == "outside_window"
    assert r["executed"] is False


# --- happy path -----------------------------------------------------------


@pytest.mark.asyncio
async def test_dispatch_creates_scoped_engine_task(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE",
                       str(tmp_path / "pause.json"))
    from app.services import task_engine
    calls: list[tuple] = []
    monkeypatch.setattr(task_engine, "spawn_task",
                        lambda *a, **k: calls.append((a, k)))
    ra = _ra()
    r = ra.run_automation(source="trigger", source_id="tr1",
                          name="Morning brief",
                          prompt="summarize my inbox highlights",
                          scope=_SCOPE)
    assert r["status"] == "dispatched" and r["executed"] is True
    assert len(calls) == 1
    task = ts.TASK_STORE.get(r["task_id"])
    assert task is not None
    meta = task.metadata_json or {}
    assert meta.get("autonomy_scope") == _SCOPE
    assert meta.get("automation", {}).get("source") == "trigger"
    assert meta.get("budget", {}).get("max_cost_usd") == 0.25
    steps = ts.TASK_STORE.steps(r["task_id"])
    assert any(s["kind"] == "nightshift" for s in steps)
    ledger = ra.automation_runs("tr1")
    assert ledger and ledger[0]["status"] == "dispatched"


# --- scheduler_live routing seam -------------------------------------------


def _mk_sched_task(scope):
    from app.services.scheduler import ScheduledTask
    return ScheduledTask(name="job", prompt="summarize my notes",
                         scope=scope)


def test_scheduler_scoped_fire_routes_to_engine(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    import app.services.run_automation as ra_mod
    from app.services import scheduler_live
    calls: list[dict] = []

    def fake_run_automation(**kw):
        calls.append(kw)
        return {"receipt_id": "x", "source": kw["source"],
                "source_id": kw["source_id"], "status": "dispatched",
                "executed": True, "task_id": "t_fake",
                "detail": "dispatched task t_fake under scope", "ts": 0.0}

    monkeypatch.setattr(ra_mod, "run_automation", fake_run_automation)
    receipt = scheduler_live.run_scheduled(_mk_sched_task(_SCOPE))
    assert len(calls) == 1 and calls[0]["source"] == "schedule"
    assert receipt["status"] == "executed" and receipt["executed"] is True
    assert receipt.get("mode") == "engine_dispatch"


def test_scheduler_unscoped_fire_stays_legacy(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    import app.services.local_text as lt
    import app.services.run_automation as ra_mod
    from app.services import scheduler_live
    called = {"ra": 0}
    monkeypatch.setattr(ra_mod, "run_automation",
                        lambda **kw: called.__setitem__("ra", called["ra"] + 1))
    monkeypatch.setattr(lt, "run_quick_text",
                        lambda *a, **k: {"ok": False, "reason": "no_local"})
    receipt = scheduler_live.run_scheduled(_mk_sched_task(None))
    assert called["ra"] == 0
    assert receipt["status"] == "skipped" and receipt["executed"] is False


def test_scheduler_scoped_fire_flag_off_stays_legacy(monkeypatch):
    monkeypatch.delenv("VANCE_AUTONOMY_SCOPES_ENABLED", raising=False)
    import app.services.local_text as lt
    import app.services.run_automation as ra_mod
    from app.services import scheduler_live
    called = {"ra": 0}
    monkeypatch.setattr(ra_mod, "run_automation",
                        lambda **kw: called.__setitem__("ra", called["ra"] + 1))
    monkeypatch.setattr(lt, "run_quick_text",
                        lambda *a, **k: {"ok": False, "reason": "no_local"})
    receipt = scheduler_live.run_scheduled(_mk_sched_task(_SCOPE))
    assert called["ra"] == 0
    assert receipt["executed"] is False


# --- trigger routing seam ---------------------------------------------------


def test_trigger_scoped_fire_routes_to_engine(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    import app.services.run_automation as ra_mod
    from app.services import triggers as trig
    calls: list[dict] = []

    def fake_run_automation(**kw):
        calls.append(kw)
        return {"receipt_id": "x", "source": kw["source"],
                "source_id": kw["source_id"], "status": "dispatched",
                "executed": True, "task_id": "t_fake",
                "detail": "dispatched task t_fake under scope", "ts": 0.0}

    monkeypatch.setattr(ra_mod, "run_automation", fake_run_automation)
    t = trig.Trigger(name="watcher", type="manual",
                     target_prompt="summarize the change", scope=_SCOPE)
    receipt = trig.fire_trigger(t, source="manual")
    assert len(calls) == 1 and calls[0]["source"] == "trigger"
    assert receipt["status"] == "executed" and receipt["executed"] is True
    assert receipt.get("mode") == "engine_dispatch"


def test_trigger_unscoped_fire_stays_legacy(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    import app.services.local_text as lt
    import app.services.run_automation as ra_mod
    from app.services import triggers as trig
    called = {"ra": 0}
    monkeypatch.setattr(ra_mod, "run_automation",
                        lambda **kw: called.__setitem__("ra", called["ra"] + 1))
    monkeypatch.setattr(lt, "run_quick_text",
                        lambda *a, **k: {"ok": False, "reason": "no_local"})
    t = trig.Trigger(name="watcher", type="manual",
                     target_prompt="summarize the change", scope=None)
    receipt = trig.fire_trigger(t, source="manual")
    assert called["ra"] == 0
    assert receipt["status"] == "skipped"


# --- backward compat: old JSON without the scope field ----------------------


def test_old_schedule_json_without_scope_loads(tmp_path, monkeypatch):
    store = tmp_path / "schedules.json"
    store.write_text(json.dumps([{
        "name": "old job", "prompt": "summarize my notes", "every": "daily",
        "next_run_ts": time.time() + 60, "approval_required": True,
        "user_id": "local", "id": "sched_old1",
        "created_at": time.time(), "enabled": True, "paused": False,
        "last_run_ts": 0.0, "last_run_status": "", "last_receipt_id": None,
        "run_count": 0,
    }]), encoding="utf-8")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", str(store))
    from app.services import scheduler as sched_mod
    fresh = sched_mod.Scheduler()
    items = fresh.list()
    assert len(items) == 1 and items[0].scope is None


def test_old_trigger_json_without_scope_loads(tmp_path, monkeypatch):
    store = tmp_path / "triggers.json"
    store.write_text(json.dumps([{
        "name": "old trigger", "type": "manual",
        "target_prompt": "summarize", "target_playbook_id": None,
        "config": {}, "boundary_scope": {}, "enabled": True, "paused": False,
        "webhook_token": None, "user_id": "local", "id": "trig_old1",
        "created_at": time.time(), "last_fire_ts": 0.0, "last_status": "",
        "fire_count": 0, "next_poll_ts": 0.0, "last_seen_digest": None,
    }]), encoding="utf-8")
    monkeypatch.setenv("VANCE_TRIGGERS_STORE", str(store))
    from app.services import triggers as trig_mod
    fresh = trig_mod.TriggerStore()
    items = fresh.list()
    assert len(items) == 1 and items[0].scope is None
