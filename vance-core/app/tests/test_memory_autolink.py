"""Auto-link memory <-> task at stage time.

A task that produces a memory candidate ("remember <fact>") stages it linked to
the originating task, and the receipt is back-filled once the task's receipt is
built. Nothing is auto-persisted; unknown-source candidates stay honest.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import task_engine
from app.services.memory_inbox import MEMORY_INBOX
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

DEV = {"Authorization": "Bearer dev-token"}


@pytest.mark.asyncio
async def test_remember_stages_linked_memory_candidate(client):
    t = BackendTask(user_prompt="remember I prefer dark mode")
    TASK_STORE.create(t)
    rid = "rid-autolink-1"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "remember I prefer dark mode", "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"
    assert final.status_reason == "memory_candidate_staged"
    assert final.state_json.get("wrote_memory") is False  # never auto-persisted

    # exactly one candidate, linked to THIS task, origin 'task', content verbatim
    linked = [i for i in MEMORY_INBOX.all() if i.task_id == t.id]
    assert len(linked) == 1
    item = linked[0]
    assert "dark mode" in item.content
    assert item.metadata.get("origin") == "task"
    # receipt linkage resolved (receipts are keyed by task_id)
    assert item.receipt_id == t.id

    # the memory receipt route resolves to the source task's receipt
    rec = client.get(f"/api/v3/memory/{item.id}/receipt", headers=DEV)
    assert rec.status_code == 200
    assert rec.json()["task_id"] == t.id

    # the public source block is honest
    items = client.get("/api/v3/memory/pending", headers=DEV).json()["items"]
    mine = next(i for i in items if i["id"] == item.id)
    assert mine["source"]["known"] is True
    assert mine["source"]["origin"] == "task"
    assert mine["source"]["receipt_available"] is True


@pytest.mark.asyncio
async def test_non_remember_task_fabricates_no_memory():
    before = {i.id for i in MEMORY_INBOX.all()}
    t = BackendTask(user_prompt="summarize my week")
    TASK_STORE.create(t)
    rid = "rid-autolink-2"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "summarize my week", "dev-user-id")
    after = {i.id for i in MEMORY_INBOX.all()}
    # a plan-only task never invents a memory candidate
    assert after == before


def test_stage_from_task_unknown_source_stays_honest():
    # A manual stage with no task carries no source/receipt — never faked.
    item = MEMORY_INBOX.stage(content="a fact with no source")
    assert item.task_id is None
    assert item.receipt_id is None
