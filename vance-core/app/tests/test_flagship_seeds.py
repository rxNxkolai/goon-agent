"""T8: flagship workflow seeds (W1/W2 schedules, W4 trigger, W3 playbook).

The seed endpoint is idempotent by name and writes DATA only: scopes ride
the created schedules/triggers, but nothing fires until the live flags are
on. W3 (workforce builder) lives in the playbook catalog.
"""

from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient

from app.main import app

DEV = {"Authorization": "Bearer dev-token"}

client = TestClient(app)


@pytest.fixture(autouse=True)
def _isolated_stores(tmp_path, monkeypatch):
    """Point the schedule/trigger stores at tmp files and reload the modules
    so the seed endpoint operates on clean registries."""
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", str(tmp_path / "schedules.json"))
    monkeypatch.setenv("VANCE_TRIGGERS_STORE", str(tmp_path / "triggers.json"))
    import app.services.scheduler as sched_mod
    import app.services.triggers as trig_mod
    importlib.reload(sched_mod)
    importlib.reload(trig_mod)
    yield
    importlib.reload(sched_mod)
    importlib.reload(trig_mod)


def test_seed_flagship_creates_then_skips():
    r1 = client.post("/api/v3/schedule/seed-flagship", headers=DEV)
    assert r1.status_code == 200
    body1 = r1.json()
    created_names = {c["name"] for c in body1["created"]}
    assert "Morning brief (W1)" in created_names
    assert "Overnight research analyst (W2)" in created_names
    assert "File janitor (W4)" in created_names
    kinds = [c["kind"] for c in body1["created"]]
    assert kinds.count("schedule") == 2 and kinds.count("trigger") == 1

    # Second call: nothing new, everything skipped.
    r2 = client.post("/api/v3/schedule/seed-flagship", headers=DEV)
    body2 = r2.json()
    assert body2["created"] == []
    assert set(body2["skipped"]) == created_names


def test_seeded_scopes_and_windows_are_attached():
    client.post("/api/v3/schedule/seed-flagship", headers=DEV)
    listed = client.get("/api/v3/schedule", headers=DEV).json()["schedules"]
    by_name = {s["name"]: s for s in listed}
    w1 = by_name["Morning brief (W1)"]
    assert w1["scope"]["mode"] == "scoped_autonomy"
    assert "draft_email" in w1["scope"]["action_allowlist"]
    assert w1["scope"]["max_cost_usd_per_run"] == 0.30
    assert w1["scope"]["window_start_hour"] == 6
    assert w1["every"] == "daily" and w1["next_run_ts"] > 0
    w2 = by_name["Overnight research analyst (W2)"]
    assert w2["scope"]["max_runs_per_day"] == 1

    trig = client.get("/api/v3/triggers", headers=DEV).json()["triggers"]
    w4 = next(t for t in trig if t["name"] == "File janitor (W4)")
    assert w4["type"] == "watch_file"
    assert w4["scope"]["model_tier"] == "eco_local"
    assert w4["config"].get("source_path")


def test_workforce_builder_playbook_present():
    listed = client.get("/api/v3/playbooks", headers=DEV).json()
    ids = {p["id"] for p in listed["playbooks"]}
    assert "workforce-builder" in ids
    one = client.get("/api/v3/playbooks/workforce-builder", headers=DEV).json()
    assert one["trigger_spec"]["kind"] == "manual"
    assert any("model" in n for n in one["needs"])
