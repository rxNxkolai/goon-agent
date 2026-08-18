"""Memory <-> receipt linkage tests.

A memory candidate may carry a source task; the API resolves whether a receipt
actually exists for it (never asserted) and exposes an HONEST source block.
Unknown-origin candidates are marked unknown, not faked.
"""

from __future__ import annotations

from app.schemas.tasks import BackendTask
from app.services.memory_inbox import MEMORY_INBOX
from app.services.task_store import TASK_STORE

DEV = {"Authorization": "Bearer dev-token"}


def _make_task_with_receipt() -> str:
    t = BackendTask(title="source task", user_prompt="did a thing",
                    metadata_json={"user_id": "local"})
    TASK_STORE.create(t)
    TASK_STORE.update(t.id, status="succeeded", status_reason="done",
                      state_json={"executed": True})
    return t.id


def test_linked_memory_exposes_source_and_receipt(client):
    tid = _make_task_with_receipt()
    staged = client.post("/api/v3/memory/stage",
                         json={"content": "user prefers concise answers",
                               "task_id": tid, "kind": "fact"}, headers=DEV)
    mid = staged.json()["item"]["id"]

    items = client.get("/api/v3/memory/pending", headers=DEV).json()["items"]
    mine = next(i for i in items if i["id"] == mid)
    assert mine["source"]["known"] is True
    assert mine["source"]["origin"] == "task"
    assert mine["source"]["task_id"] == tid
    assert mine["source"]["receipt_available"] is True
    assert mine["source"]["receipt_endpoint"] == f"/api/v3/memory/{mid}/receipt"

    # the linked receipt resolves to the source task's receipt
    rec = client.get(f"/api/v3/memory/{mid}/receipt", headers=DEV)
    assert rec.status_code == 200
    body = rec.json()
    assert body["task_id"] == tid
    assert body["receipt"]["task_id"] == tid


def test_unknown_source_is_marked_honestly(client):
    staged = client.post("/api/v3/memory/stage",
                         json={"content": "a fact with no source"}, headers=DEV)
    mid = staged.json()["item"]["id"]
    items = client.get("/api/v3/memory/pending", headers=DEV).json()["items"]
    mine = next(i for i in items if i["id"] == mid)
    assert mine["source"]["known"] is False
    assert mine["source"]["origin"] == "unknown"
    assert mine["source"]["receipt_available"] is False

    # the receipt route is honest about the missing source
    rec = client.get(f"/api/v3/memory/{mid}/receipt", headers=DEV)
    assert rec.status_code == 404
    assert rec.json()["detail"] == "no_source_task"


def test_memory_receipt_route_404s_for_unknown_item(client):
    r = client.get("/api/v3/memory/mem_does_not_exist/receipt", headers=DEV)
    assert r.status_code == 404
    assert r.json()["detail"] == "memory_item_not_found"


def test_status_reports_source_linkage():
    MEMORY_INBOX.stage(content="linked", task_id="some-task")
    MEMORY_INBOX.stage(content="unlinked")
    st = MEMORY_INBOX.status()
    assert "linked_to_source_task" in st and "unknown_source" in st
    assert st["linked_to_source_task"] >= 1
    assert st["unknown_source"] >= 1


def test_memory_receipt_route_requires_auth(client):
    assert client.get("/api/v3/memory/x/receipt").status_code in (401, 403)
