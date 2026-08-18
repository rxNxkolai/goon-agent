"""Growing memory v1.5 — flag-gated recall hook in the task engine.

Recall is surfaced TRANSPARENTLY in the task log (→ receipt), never injected
into the prompt. Flag OFF (default) = no recall, no behavior change.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import task_engine
from app.services.memory_store import MEMORY_STORE
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB


def _recall_logs(task_id: str) -> list[str]:
    task = TASK_STORE.get(task_id, include_logs=True)
    return [e.message for e in (task.logs or []) if "memory recall" in (e.message or "")]


@pytest.mark.asyncio
async def test_recall_hook_noop_when_flag_off(monkeypatch):
    monkeypatch.delenv("VANCE_MEMORY_RECALL_ENABLED", raising=False)
    t = BackendTask(user_prompt="summarize my week")
    TASK_STORE.create(t)
    rid = "rid-recall-off"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "summarize my week", "dev-user-id")
    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded"          # behavior unchanged
    assert _recall_logs(t.id) == []             # no recall surfaced


@pytest.mark.asyncio
async def test_recall_hook_surfaces_when_flag_on(monkeypatch):
    monkeypatch.setenv("VANCE_MEMORY_RECALL_ENABLED", "1")
    # canned recall so the test needs no real index/daemon
    monkeypatch.setattr(MEMORY_STORE, "recall_at_task_start",
                        lambda message, **k: {"enabled": True, "count": 1,
                                              "recalled": [{"id": "mem_abc"}]})
    t = BackendTask(user_prompt="summarize my week")
    TASK_STORE.create(t)
    rid = "rid-recall-on"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "summarize my week", "dev-user-id")
    logs = _recall_logs(t.id)
    assert len(logs) == 1
    assert "mem_abc" in logs[0] and "not injected" in logs[0]


@pytest.mark.asyncio
async def test_recall_hook_never_raises_into_task(monkeypatch):
    monkeypatch.setenv("VANCE_MEMORY_RECALL_ENABLED", "1")
    def _boom(*a, **k):
        raise RuntimeError("store down")
    monkeypatch.setattr(MEMORY_STORE, "recall_at_task_start", _boom)
    t = BackendTask(user_prompt="summarize my week")
    TASK_STORE.create(t)
    rid = "rid-recall-err"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, "summarize my week", "dev-user-id")
    assert TASK_STORE.get(t.id).status == "succeeded"  # error swallowed
