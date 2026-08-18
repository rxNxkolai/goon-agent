"""Governor in the engine — scope-aware approval decisions (flag-gated).

A task carrying an ``autonomy_scope`` grant in metadata may auto-approve an
ALLOWLISTED high-risk action and continue routing instead of pausing. Flag
off, no scope, or a non-allowlisted action: byte-identical pause behavior
(test_task_engine_approvals.py proves the default path stays untouched).
"""

from __future__ import annotations

import asyncio

import pytest

from app.schemas.tasks import BackendTask
from app.services import approval_engine, task_engine
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

_SEND_PROMPT = "Send an email to my teacher saying I will submit tonight."

_SCOPE_ALLOW_SEND = {
    "mode": "scoped_autonomy",
    "action_allowlist": ["send_email"],
    "max_cost_usd_per_run": 0.25,
    "max_runs_per_day": 3,
}

_SCOPE_NO_SEND = {
    "mode": "scoped_autonomy",
    "action_allowlist": ["summarize", "read"],
}


def _mk(prompt: str, scope: dict | None) -> tuple[str, str]:
    meta = {"request_id": "rid", "project_id": "personal"}
    if scope is not None:
        meta["autonomy_scope"] = scope
    t = BackendTask(user_prompt=prompt, metadata_json=meta)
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
async def test_scope_allowlisted_high_action_skips_pause(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    tid, rid = _mk(_SEND_PROMPT, _SCOPE_ALLOW_SEND)
    await task_engine.run_task(tid, rid, _SEND_PROMPT, "dev-user-id")
    final = TASK_STORE.get(tid, include_logs=True)
    # Never paused: no pending approval, no approval_required event.
    assert final.status != "waiting_approval"
    assert approval_engine.for_task(tid) == []
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "approval_required" not in kinds
    # The governor announced itself in the log and the step journal.
    logs = " | ".join(l.message for l in (final.logs or []))
    assert "governor:" in logs and "auto-approved" in logs
    steps = TASK_STORE.steps(tid)
    assert any(s["kind"] == "governor" for s in steps)
    # Honest terminal state (no OpenClaw in tests): failed or succeeded is
    # fine, faked completion of a send is not.
    assert final.status in {"failed", "succeeded"}
    assert final.status_reason != "approved_not_implemented"


@pytest.mark.asyncio
async def test_scope_without_allowlist_parks_like_today(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    tid, rid = _mk(_SEND_PROMPT, _SCOPE_NO_SEND)
    runner = asyncio.create_task(
        task_engine.run_task(tid, rid, _SEND_PROMPT, "dev-user-id"))
    st = await _wait_status(tid, {"waiting_approval"})
    assert st == "waiting_approval"
    pend = approval_engine.for_task(tid)
    assert len(pend) == 1
    final_logs = TASK_STORE.get(tid, include_logs=True).logs or []
    assert any("governor: parked" in l.message for l in final_logs)
    approval_engine.resolve(pend[0].id, "deny")
    await runner


@pytest.mark.asyncio
async def test_flag_off_ignores_scope_entirely(monkeypatch):
    monkeypatch.delenv("VANCE_AUTONOMY_SCOPES_ENABLED", raising=False)
    tid, rid = _mk(_SEND_PROMPT, _SCOPE_ALLOW_SEND)
    runner = asyncio.create_task(
        task_engine.run_task(tid, rid, _SEND_PROMPT, "dev-user-id"))
    st = await _wait_status(tid, {"waiting_approval"})
    assert st == "waiting_approval"
    pend = approval_engine.for_task(tid)
    assert len(pend) == 1
    approval_engine.resolve(pend[0].id, "deny")
    await runner
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "approval_required" in kinds


@pytest.mark.asyncio
async def test_payment_stays_blocked_under_permissive_scope(monkeypatch):
    monkeypatch.setenv("VANCE_AUTONOMY_SCOPES_ENABLED", "1")
    scope = {"mode": "full_autonomy_with_caps",
             "action_allowlist": ["send_email", "post_content"]}
    prompt = "Buy Air Force 1s in size 9.5."
    tid, rid = _mk(prompt, scope)
    await task_engine.run_task(tid, rid, prompt, "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "failed"
    assert final.status_reason == "payment_blocked"
