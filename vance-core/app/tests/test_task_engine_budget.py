"""Task engine × Phase 7 budget integration (no safety regression)."""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import native_desktop, task_engine
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB


def _mk(prompt, budget=None):
    t = BackendTask(user_prompt=prompt,
                    metadata_json={"budget": budget} if budget else {})
    TASK_STORE.create(t)
    rid = f"rid-{t.id}"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    return t.id, rid


@pytest.mark.asyncio
async def test_notepad_still_works_and_emits_usage(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_NATIVE_TOOLS", "1")  # dev-only native path
    import tempfile, time
    from pathlib import Path
    fp = Path(tempfile.gettempdir()) / f"vb-{time.time()}.txt"
    fp.write_text(task_engine._PLAN_TEXT, encoding="utf-8")
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(native_desktop, "notepad_running", lambda: True)
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda text: native_desktop.DesktopResult(
                            True, "opened with plan", pid=1, file=str(fp)))
    tid, rid = _mk("Open Notepad and write a short plan for my day.")
    await task_engine.run_task(tid, rid,
                               "Open Notepad and write a short plan for my day.",
                               "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "succeeded"
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "usage" in kinds
    assert "budget_exceeded" not in kinds
    usage = next(e for e in HUB.buffered(rid) if e.kind == "usage")
    assert usage.payload["metadata"]["estimated"] is True
    assert usage.payload["metadata"]["model_tier"] == "T0"


@pytest.mark.asyncio
async def test_buy_blocks_early_no_completion():
    tid, rid = _mk("Buy Air Force 1s in size 9.5.")
    await task_engine.run_task(tid, rid, "Buy Air Force 1s in size 9.5.",
                               "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "failed"
    assert final.status_reason == "payment_blocked"
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "task_completed" not in kinds  # never wastes a planner / completes


@pytest.mark.asyncio
async def test_research_allowed_with_budget():
    tid, rid = _mk("Find the cheapest Air Force 1s in size 9.5 and make a "
                   "comparison. Do not buy anything.")
    await task_engine.run_task(
        tid, rid, "Find the cheapest Air Force 1s in size 9.5 and make a "
        "comparison. Do not buy anything.", "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "succeeded"
    assert final.status_reason == "research_only"
    assert final.state_json.get("purchased") is False


@pytest.mark.asyncio
async def test_tiny_budget_exceeds_safely_no_completion():
    tid, rid = _mk("Research every laptop on the internet and produce a huge "
                   "detailed report about all of them.",
                   budget={"max_total_tokens": 50})
    await task_engine.run_task(
        tid, rid, "Research every laptop on the internet and produce a huge "
        "detailed report about all of them.", "dev-user-id")
    final = TASK_STORE.get(tid)
    assert final.status == "cost_capped"
    assert final.status_reason == "budget_exceeded"
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "budget_exceeded" in kinds
    assert "task_completed" not in kinds  # budget breach never completes
