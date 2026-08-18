"""Draft-first surface — a draft task exposes its structured draft in the receipt.

Send stays OAuth-blocked (sent=False, send_blocked_reason). No real send.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import task_engine
from app.services.receipt_builder import build_receipt
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

DEV = {"Authorization": "Bearer dev-token"}


@pytest.mark.asyncio
async def test_draft_email_task_exposes_structured_draft():
    msg = "Draft an email to my teacher about the deadline. Do not send it."
    t = BackendTask(user_prompt=msg)
    TASK_STORE.create(t)
    rid = "rid-draft-1"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, msg, "dev-user-id")

    final = TASK_STORE.get(t.id)
    assert final.status == "succeeded" and final.status_reason == "draft_prepared"

    receipt = build_receipt(t.id)
    draft = receipt["draft"]
    assert draft is not None and draft["kind"] == "email_draft"
    assert "subject" in draft and "body" in draft
    # send is hard-off — never sent, OAuth-blocked
    assert draft["sent"] is False
    assert receipt["execution"]["sent"] is False
    assert receipt["execution"]["send_blocked_reason"] == "oauth_not_configured"


@pytest.mark.asyncio
async def test_calendar_proposal_task_exposes_structured_proposal():
    msg = "Prepare a calendar event for the Q3 planning meeting."
    t = BackendTask(user_prompt=msg)
    TASK_STORE.create(t)
    rid = "rid-draft-2"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, msg, "dev-user-id")

    receipt = build_receipt(t.id)
    draft = receipt["draft"]
    assert draft is not None and draft["kind"] == "calendar_proposal"
    assert "title" in draft and draft["sent"] is False


@pytest.mark.asyncio
async def test_draft_visible_via_receipt_endpoint(client):
    msg = "Draft an email about lunch. Do not send."
    t = BackendTask(user_prompt=msg)
    TASK_STORE.create(t)
    rid = "rid-draft-3"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, msg, "dev-user-id")

    body = client.get(f"/api/v3/tasks/{t.id}/receipt", headers=DEV).json()
    assert body["receipt"]["draft"]["kind"] == "email_draft"
    assert body["receipt"]["draft"]["sent"] is False
