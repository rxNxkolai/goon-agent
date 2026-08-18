"""Scheduler tests — local, approval-gated, DRY-RUN-ONLY.

Isolated to a temp store via VANCE_SCHEDULE_STORE so the real schedules.json is
never touched. The core invariant under test: a dry-run produces a plan and
**executes nothing**, and there is no executor running.
"""

from __future__ import annotations

import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def sched(monkeypatch):
    """Fresh Scheduler bound to a temp store."""
    tmp = os.path.join(tempfile.gettempdir(), f"vance-sched-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", tmp)
    # Re-import a fresh instance bound to the temp path.
    import importlib
    from app.services import scheduler as sched_mod
    importlib.reload(sched_mod)
    yield sched_mod.SCHEDULER
    try:
        os.remove(tmp)
    except OSError:
        pass


def test_create_and_list(sched):
    t = sched.create(name="morning digest", prompt="summarize my inbox", every="daily")
    assert t.id.startswith("sched_")
    assert t.approval_required is True  # default-safe
    ids = {x.id for x in sched.list()}
    assert t.id in ids


def test_create_validates_inputs(sched):
    with pytest.raises(ValueError):
        sched.create(name="", prompt="x")
    with pytest.raises(ValueError):
        sched.create(name="x", prompt="")
    with pytest.raises(ValueError):
        sched.create(name="x", prompt="y", every="every-3-seconds")


def test_dry_run_executes_nothing(sched):
    t = sched.create(name="weekly report", prompt="compile the weekly report", every="weekly")
    plan = sched.dry_run(t.id)
    assert plan is not None
    assert plan["executed"] is False          # the core invariant
    assert plan["approval_required"] is True
    assert plan["would_run_prompt"] == "compile the weekly report"
    assert "no background executor" in plan["note"]


def test_dry_run_next_picks_soonest(sched):
    import time
    far = sched.create(name="far", prompt="later", every="once", next_run_ts=time.time() + 10_000)
    near = sched.create(name="near", prompt="sooner", every="once", next_run_ts=time.time() + 5)
    plan = sched.dry_run_next()
    assert plan is not None and plan["schedule_id"] == near.id
    assert far.id != near.id


def test_dry_run_next_none_when_empty(sched):
    assert sched.dry_run_next() is None


def test_delete(sched):
    t = sched.create(name="temp", prompt="temp task")
    assert sched.delete(t.id) is True
    assert sched.get(t.id) is None
    assert sched.delete("sched_missing") is False


def test_status_reports_no_executor(sched):
    sched.create(name="x", prompt="y")
    st = sched.status()
    assert st["executor_running"] is False
    assert st["dry_run_only"] is True
    assert st["count"] >= 1


def test_persistence_survives_reload(monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(), f"vance-sched-persist-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", tmp)
    import importlib
    from app.services import scheduler as m
    importlib.reload(m)
    t = m.SCHEDULER.create(name="persist", prompt="remember me", every="daily")
    # New instance reads the same file.
    importlib.reload(m)
    assert any(x.id == t.id for x in m.SCHEDULER.list())
    try:
        os.remove(tmp)
    except OSError:
        pass


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_schedule_routes(client, monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(), f"vance-sched-routes-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", tmp)
    import importlib
    from app.services import scheduler as m
    importlib.reload(m)

    created = client.post("/api/v3/schedule",
                          json={"name": "nightly", "prompt": "back up notes", "every": "daily"},
                          headers=DEV)
    assert created.status_code == 200
    sid = created.json()["schedule"]["id"]

    listed = client.get("/api/v3/schedule", headers=DEV).json()
    assert listed["executor_running"] is False
    assert any(s["id"] == sid for s in listed["schedules"])

    dry = client.post(f"/api/v3/schedule/{sid}/dry_run", headers=DEV).json()
    assert dry["ok"] is True
    assert dry["plan"]["executed"] is False

    assert client.delete(f"/api/v3/schedule/{sid}", headers=DEV).json()["ok"] is True
    # unauth is rejected
    assert client.get("/api/v3/schedule").status_code in (401, 403)
    try:
        os.remove(tmp)
    except OSError:
        pass
