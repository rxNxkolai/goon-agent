"""Streaming — usage / budget_warning / budget_exceeded events."""

from __future__ import annotations

import pytest

from app.schemas.events import INTERNAL_KINDS, map_internal_to_execution
from app.services import task_engine
from app.services.budget_guard import BUDGET_GUARD, TaskBudget
from app.streaming.hub import HUB


def test_event_kinds_registered_and_mapped():
    for k in ("usage", "budget_warning", "budget_exceeded"):
        assert k in INTERNAL_KINDS
    assert map_internal_to_execution("budget_exceeded") == "workflow_failed"
    assert map_internal_to_execution("budget_warning") == "step_feedback"


@pytest.mark.asyncio
async def test_usage_event_payload_shape():
    rid = "rid-usage-shape"
    HUB.register_owner(rid, "u", task_id="tu")
    BUDGET_GUARD.register("tu", TaskBudget(max_total_tokens=10_000,
                                           max_cost_usd=1.0, max_model_calls=10))
    await task_engine._account("tu", rid, tier="T1", agent="vance",
                               in_tok=100, out_tok=50, reason="plan",
                               is_model_call=True)
    usage = next(e for e in HUB.buffered(rid) if e.kind == "usage")
    m = usage.payload["metadata"]
    for k in ("task_id", "model_tier", "input_tokens_estimated",
              "output_tokens_estimated", "estimated_cost_usd",
              "budget_remaining", "estimated"):
        assert k in m
    assert m["estimated"] is True


@pytest.mark.asyncio
async def test_budget_warning_emitted_near_limit():
    rid = "rid-warn"
    HUB.register_owner(rid, "u", task_id="tw")
    BUDGET_GUARD.register("tw", TaskBudget(max_total_tokens=1000,
                                           max_cost_usd=1.0, max_model_calls=50))
    # Push to ~85% to cross the 80% warn threshold.
    await task_engine._account("tw", rid, tier="T1", agent="vance",
                               in_tok=500, out_tok=360, reason="plan",
                               is_model_call=True)
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "usage" in kinds
    assert "budget_warning" in kinds


@pytest.mark.asyncio
async def test_budget_exceeded_is_terminal_in_stream():
    from app.streaming import sse
    assert "budget_exceeded" in sse._TERMINAL_KINDS
