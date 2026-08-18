"""Memory inbox unit tests — pending memory writes, approve, reject."""

from __future__ import annotations

from app.services.memory_inbox import MEMORY_INBOX, MemoryInbox


def _fresh() -> MemoryInbox:
    return MemoryInbox()


def test_stage_creates_pending_item():
    inbox = _fresh()
    item = inbox.stage(content="user is in NYC", task_id="task_x",
                       user_id="dev-user-id")
    assert item.status == "pending"
    assert item.task_id == "task_x"
    assert item.id.startswith("mem_")


def test_pending_list_filters_by_status():
    inbox = _fresh()
    a = inbox.stage(content="a")
    b = inbox.stage(content="b")
    inbox.approve(a.id)
    pending = inbox.pending()
    assert b.id in {i.id for i in pending}
    assert a.id not in {i.id for i in pending}


def test_approve_then_double_approve_returns_none():
    inbox = _fresh()
    item = inbox.stage(content="hi")
    decided = inbox.approve(item.id, reason="ack")
    assert decided is not None
    assert decided.status == "approved"
    assert decided.decision_reason == "ack"
    # Second call returns None — already decided, not re-pending.
    assert inbox.approve(item.id) is None


def test_reject_marks_rejected_with_reason():
    inbox = _fresh()
    item = inbox.stage(content="should be rejected")
    decided = inbox.reject(item.id, reason="not useful")
    assert decided is not None
    assert decided.status == "rejected"
    assert decided.decision_reason == "not useful"


def test_status_counts_by_status():
    inbox = _fresh()
    a = inbox.stage(content="a")
    b = inbox.stage(content="b")
    c = inbox.stage(content="c")
    inbox.approve(a.id)
    inbox.reject(b.id)
    s = inbox.status()
    assert s["ok"] is True
    assert s["durable"] is False
    assert s["total"] == 3
    assert s["by_status"].get("approved") == 1
    assert s["by_status"].get("rejected") == 1
    assert s["by_status"].get("pending") == 1


def test_singleton_module_instance_exposed():
    assert isinstance(MEMORY_INBOX, MemoryInbox)
