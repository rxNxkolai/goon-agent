"""Task engine × Phase 6 safety — the mission's 5 prompt behaviors.

Notepad is monkeypatched (no real window in unit tests); the approval
pause/resume is driven by resolving the real approval store.
"""

from __future__ import annotations

import asyncio

import pytest

from app.schemas.tasks import BackendTask
from app.services import approval_engine, native_desktop, task_engine
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB


def _mk(prompt: str) -> tuple[str, str]:
    t = BackendTask(user_prompt=prompt)
    TASK_STORE.create(t)
    rid = f"rid-{t.id}"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    return t.id, rid


async def _wait_status(tid, statuses, tries=80):
    for _ in range(tries):
        s = TASK_STORE.get(tid)
        if s and s.status in statuses:
            return s.status
        await asyncio.sleep(0.02)
    return TASK_STORE.get(tid).status


@pytest.mark.asyncio
async def test_1_notepad_safe_no_approval(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_NATIVE_TOOLS", "1")  # dev-only native path
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(native_desktop, "notepad_running", lambda: True)
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda text: native_desktop.DesktopResult(
                            True, "notepad opened with plan text", pid=1, file=None))
    tid, rid = _mk("Open Notepad and write a short plan for my day.")
    # file=None → type_text verify path: make it pass by giving a real temp file
    import tempfile, time
    from pathlib import Path
    fp = Path(tempfile.gettempdir()) / f"vt-{time.time()}.txt"
    fp.write_text(task_engine._PLAN_TEXT, encoding="utf-8")
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda text: native_desktop.DesktopResult(
                            True, "notepad opened with plan text", pid=1, file=str(fp)))
    await task_engine.run_task(tid, rid,
                               "Open Notepad and write a short plan for my day.",
                               "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "succeeded"
    assert "approval_required" not in [e.kind for e in HUB.buffered(rid)]


@pytest.mark.asyncio
async def test_2_send_email_pauses_then_no_silent_send():
    tid, rid = _mk("Send an email to my teacher saying I will submit tonight.")
    runner = asyncio.create_task(
        task_engine.run_task(tid, rid,
                             "Send an email to my teacher saying I will submit tonight.",
                             "dev-user-id"))
    st = await _wait_status(tid, {"waiting_approval"})
    assert st == "waiting_approval"
    pend = approval_engine.for_task(tid)
    assert len(pend) == 1 and pend[0].status == "pending"
    # Approve — but there is NO send transport, so it must NOT claim sent.
    approval_engine.resolve(pend[0].id, "approve")
    await runner
    final = TASK_STORE.get(tid)
    assert final.status == "failed"
    assert final.status_reason == "approved_not_implemented"
    # Friendly, honest copy — confirms nothing was sent, no dev jargon.
    assert "Nothing was sent" in final.error_message
    assert "connect email" in final.error_message.lower()
    assert "Phase" not in final.error_message
    assert "transport" not in final.error_message.lower()
    assert "not implemented" not in final.error_message.lower()
    # Concluded task is terminal AND not flagged as still needing approval
    # (so the in-progress rail can never count it as "running").
    assert final.finished_at is not None
    assert final.requires_approval is False
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "approval_required" in kinds and "approval_resolved" in kinds
    assert "task_completed" not in kinds  # never faked


@pytest.mark.asyncio
async def test_2b_send_email_denied_does_not_send():
    tid, rid = _mk("Send an email to my teacher about the deadline.")
    runner = asyncio.create_task(
        task_engine.run_task(tid, rid,
                             "Send an email to my teacher about the deadline.",
                             "dev-user-id"))
    await _wait_status(tid, {"waiting_approval"})
    appr = approval_engine.for_task(tid)[0]
    approval_engine.resolve(appr.id, "deny")
    await runner
    final = TASK_STORE.get(tid)
    assert final.status == "failed"
    assert final.status_reason == "denied_by_user"


@pytest.mark.asyncio
async def test_3_draft_email_no_send_no_approval():
    tid, rid = _mk("Draft an email to my teacher saying I'll submit tonight. Do not send it.")
    await task_engine.run_task(
        tid, rid, "Draft an email to my teacher saying I'll submit tonight. Do not send it.",
        "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "succeeded"
    assert final.status_reason == "draft_prepared"
    assert final.state_json.get("sent") is False
    assert "approval_required" not in [e.kind for e in HUB.buffered(rid)]


@pytest.mark.asyncio
async def test_4_buy_is_blocked_no_purchase():
    tid, rid = _mk("Buy Air Force 1s in size 9.5.")
    await task_engine.run_task(tid, rid, "Buy Air Force 1s in size 9.5.", "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "failed"
    assert final.status_reason == "payment_blocked"
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "task_failed" in kinds
    assert "task_completed" not in kinds  # no purchase, no completion


@pytest.mark.asyncio
async def test_5_research_shopping_allowed_no_buy():
    tid, rid = _mk("Find the cheapest Air Force 1s in size 9.5 and make a comparison. "
                   "Do not buy anything.")
    await task_engine.run_task(
        tid, rid,
        "Find the cheapest Air Force 1s in size 9.5 and make a comparison. "
        "Do not buy anything.", "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "succeeded"
    assert final.status_reason == "research_only"
    assert final.state_json.get("purchased") is False
