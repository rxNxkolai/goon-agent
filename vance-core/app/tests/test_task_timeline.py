"""Agent visibility v1 — task lifecycle timeline from real evidence."""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import task_engine, task_timeline
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

DEV = {"Authorization": "Bearer dev-token"}


def test_unknown_task_returns_none():
    assert task_timeline.build_timeline("task_does_not_exist") is None


@pytest.mark.asyncio
async def test_timeline_for_remember_task_shows_memory_phase():
    t = BackendTask(user_prompt="remember I prefer dark mode")
    TASK_STORE.create(t)
    rid = "rid-tl-1"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "remember I prefer dark mode", "dev-user-id")

    tl = task_timeline.build_timeline(t.id)
    assert tl is not None
    phases = {p["phase"]: p for p in tl["phases"]}
    assert phases["received"]["status"] == "done"
    assert phases["risk_checked"]["status"] == "done"
    assert phases["executed"]["status"] == "done"          # succeeded
    assert phases["memory_candidate_staged"]["status"] == "done"  # remember staged
    assert tl["final_status"] == "succeeded"


@pytest.mark.asyncio
async def test_timeline_endpoint(client):
    t = BackendTask(user_prompt="summarize my week")
    TASK_STORE.create(t)
    rid = "rid-tl-2"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "summarize my week", "dev-user-id")

    r = client.get(f"/api/v3/tasks/{t.id}/timeline", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["task_id"] == t.id
    assert [p["phase"] for p in body["phases"]][0] == "received"
    assert body["phase_count_done"] >= 2


def test_timeline_endpoint_404(client):
    assert client.get("/api/v3/tasks/nope/timeline", headers=DEV).status_code == 404


def test_memory_recalled_phase_present_and_evidence_based():
    """The memory_recalled phase exists and is 'done' only with a real recall
    log (flag-gated recall surfaced a memory), else 'na' — never fabricated."""
    from app.services.task_store import TASK_STORE
    from app.schemas.tasks import BackendTask
    from app.services.task_timeline import build_timeline
    t = BackendTask(title="recall demo", user_prompt="do a thing")
    TASK_STORE.create(t)
    tl = build_timeline(t.id)
    phases = {p["phase"]: p for p in tl["phases"]}
    assert "memory_recalled" in phases
    assert phases["memory_recalled"]["status"] == "na"   # no recall log → honest na
    TASK_STORE.add_log(t.id, "info", "memory recall: 2 relevant memory(ies) [m1, m2] surfaced (not injected)")
    tl2 = build_timeline(t.id)
    p2 = {p["phase"]: p for p in tl2["phases"]}["memory_recalled"]
    assert p2["status"] == "done" and "recall" in p2["detail"].lower()
    TASK_STORE.delete(t.id)
