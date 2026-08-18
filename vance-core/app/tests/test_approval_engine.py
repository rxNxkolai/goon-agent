"""Approval engine — create / approve / deny / expire / no-resume-without."""

from __future__ import annotations

import asyncio

import pytest

from app.services import approval_engine


def _req(task_id="t1"):
    return approval_engine.request_approval(
        task_id=task_id, action_type="send_email", title="Approve: send email",
        summary="wants to send an email", reason="high risk", risk_level="high",
        destination="teacher")


def test_create_pending():
    a = _req("task-create")
    assert a.status == "pending"
    assert a in approval_engine.list_pending()
    assert approval_engine.get(a.id).task_id == "task-create"


@pytest.mark.asyncio
async def test_approve_wakes_waiter():
    a = _req("task-appr")

    async def waiter():
        return await approval_engine.wait_for_decision(a.id, timeout=5)

    w = asyncio.create_task(waiter())
    await asyncio.sleep(0.05)
    resolved = approval_engine.resolve(a.id, "approve", note="ok")
    assert resolved.status == "approved"
    decision, note = await w
    assert decision == "approved"
    assert note == "ok"


@pytest.mark.asyncio
async def test_deny():
    a = _req("task-deny")
    approval_engine.resolve(a.id, "deny")
    decision, _ = await approval_engine.wait_for_decision(a.id, timeout=2)
    assert decision == "denied"
    assert approval_engine.get(a.id).status == "denied"


@pytest.mark.asyncio
async def test_timeout_auto_denies_never_auto_approves():
    a = _req("task-exp")
    decision, note = await approval_engine.wait_for_decision(a.id, timeout=0.15)
    assert decision == "expired"  # NEVER "approved" on timeout
    assert approval_engine.get(a.id).status == "expired"


def test_resolve_unknown_is_none():
    assert approval_engine.resolve("nope", "approve") is None


def test_cannot_resolve_twice():
    a = _req("task-twice")
    assert approval_engine.resolve(a.id, "approve") is not None
    assert approval_engine.resolve(a.id, "deny") is None  # already closed
