"""Part 3 UI API surface: scope PATCH on schedules/triggers + the persisted
Nightshift runs ledger endpoint."""

from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient

from app.main import app

DEV = {"Authorization": "Bearer dev-token"}

client = TestClient(app)


@pytest.fixture(autouse=True)
def _isolated_stores(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", str(tmp_path / "schedules.json"))
    monkeypatch.setenv("VANCE_TRIGGERS_STORE", str(tmp_path / "triggers.json"))
    import app.services.scheduler as sched_mod
    import app.services.triggers as trig_mod
    importlib.reload(sched_mod)
    importlib.reload(trig_mod)
    yield
    importlib.reload(sched_mod)
    importlib.reload(trig_mod)


_SCOPE = {"mode": "scoped_autonomy", "action_allowlist": ["summarize"],
          "max_cost_usd_per_run": 0.10, "max_runs_per_day": 2}


def test_schedule_scope_patch_set_and_clear():
    c = client.post("/api/v3/schedule", headers=DEV,
                    json={"name": "job", "prompt": "summarize my notes",
                          "every": "daily"}).json()
    sid = c["schedule"]["id"]
    assert c["schedule"]["scope"] is None
    r = client.patch(f"/api/v3/schedule/{sid}/scope", headers=DEV,
                     json={"scope": _SCOPE})
    assert r.status_code == 200
    assert r.json()["schedule"]["scope"]["mode"] == "scoped_autonomy"
    r2 = client.patch(f"/api/v3/schedule/{sid}/scope", headers=DEV,
                      json={"scope": None})
    assert r2.json()["schedule"]["scope"] is None
    assert client.patch("/api/v3/schedule/nope/scope", headers=DEV,
                        json={"scope": _SCOPE}).status_code == 404


def test_trigger_scope_patch_set_and_clear():
    c = client.post("/api/v3/triggers", headers=DEV,
                    json={"name": "watcher", "type": "manual",
                          "target_prompt": "summarize"}).json()
    tid = c["trigger"]["id"]
    r = client.patch(f"/api/v3/triggers/{tid}/scope", headers=DEV,
                     json={"scope": _SCOPE})
    assert r.status_code == 200
    assert r.json()["trigger"]["scope"]["max_runs_per_day"] == 2
    r2 = client.patch(f"/api/v3/triggers/{tid}/scope", headers=DEV,
                      json={"scope": None})
    assert r2.json()["trigger"]["scope"] is None


def test_nightshift_runs_endpoint(tmp_path, monkeypatch):
    # Isolate the task-store db so ledger rows land in a tmp table.
    import app.services.task_store as ts_mod
    original = ts_mod.TASK_STORE
    monkeypatch.setenv("VANCE_TASK_STORE_DB", str(tmp_path / "tasks.db"))
    importlib.reload(ts_mod)
    try:
        from app.services.run_automation import record_automation_run
        record_automation_run(source="schedule", source_id="s1",
                              task_id="t1", status="dispatched")
        record_automation_run(source="schedule", source_id="s1",
                              task_id=None, status="over_daily_cap")
        r = client.get("/api/v3/autonomy/nightshift-runs", headers=DEV)
        assert r.status_code == 200
        body = r.json()
        assert body["count"] >= 2
        assert body["by_status"].get("dispatched", 0) >= 1
        assert body["dispatched_today"] >= 1
        scoped = client.get("/api/v3/autonomy/nightshift-runs?source_id=s1",
                            headers=DEV).json()
        assert all(run["source_id"] == "s1" for run in scoped["runs"])
    finally:
        try:
            ts_mod.TASK_STORE._close()
        except Exception:  # noqa: BLE001
            pass
        ts_mod.TASK_STORE = original
