"""Tests for the real-usage ingestion path on CostTracker.

These cover the cost-meter ingestion gap: when we are handed real
(model, tokens_in, tokens_out) counts, the USD figure must come from the
authoritative named-model price table (mirrored from
ghost-core/runtime/telemetry.py), NOT the inflated provider-neutral
T0/T1/T2 tier table. When no real model name is known we fall back to the
tier estimate so existing behaviour is preserved.
"""
from __future__ import annotations

from app.services.cost_tracker import (
    CostTracker,
    estimate_cost_usd,
    estimate_usd_for_model,
    record_usage_cost,
)


def test_named_model_price_matches_telemetry_not_tier():
    """gpt-4o-mini must price at the telemetry value (0.15 in / 0.60 out per
    1M), not the inflated T1 tier value (0.80 in / 4.00 out)."""
    real = estimate_usd_for_model("gpt-4o-mini", 1_000, 1_000)
    # telemetry math: (1000*0.15 + 1000*0.60) / 1e6
    assert abs(real - 0.00075) < 1e-9
    tier = estimate_cost_usd("T1", 1_000, 1_000)
    # tier math: (1000*0.80 + 1000*4.00) / 1e6 = 0.0048
    assert abs(tier - 0.0048) < 1e-9
    # The whole point: the real model price is dramatically cheaper.
    assert real < tier
    assert tier / real > 5.0


def test_record_usage_cost_prefers_real_model_price():
    """When a known model name is supplied, the dispatch helper prices from
    the named-model table."""
    usd = record_usage_cost(tier="T1", model="gpt-4o-mini",
                            in_tokens=1_000, out_tokens=1_000)
    assert abs(usd - 0.00075) < 1e-9


def test_record_usage_cost_falls_back_to_tier_when_model_unknown():
    """No model name → fall back to the tier estimate (existing behaviour)."""
    usd = record_usage_cost(tier="T1", model=None,
                            in_tokens=1_000, out_tokens=1_000)
    assert abs(usd - estimate_cost_usd("T1", 1_000, 1_000)) < 1e-9


def test_record_usage_cost_unrecognised_model_falls_back_to_tier():
    """A model string we don't have a price for must not silently bill $0;
    it falls back to the tier estimate."""
    usd = record_usage_cost(tier="T2", model="some-future-model-x",
                            in_tokens=1_000, out_tokens=1_000)
    assert abs(usd - estimate_cost_usd("T2", 1_000, 1_000)) < 1e-9


def test_estimate_usd_for_model_unknown_returns_none():
    """The pure pricer returns None for unknown models so callers can decide
    how to fall back (vs. silently returning 0.0)."""
    assert estimate_usd_for_model("totally-unknown", 1_000, 1_000) is None


def test_tracker_record_usage_uses_real_price_and_keeps_estimated_flag():
    """CostTracker.record_usage records a row priced from the real model and
    still flags estimated=True (token counts may be exact but it is never
    billed-by-provider truth)."""
    ct = CostTracker()
    rec = ct.record_usage(
        task_id="task-1", agent_id="vance", tier="T1", reason="chat.reply",
        in_tokens=2_000, out_tokens=500, model_name="gpt-4o-mini",
    )
    # real price: (2000*0.15 + 500*0.60) / 1e6 = (300 + 300)/1e6 = 0.0006
    assert abs(rec.estimated_cost_usd - 0.0006) < 1e-9
    assert rec.estimated is True
    assert rec.model_name == "gpt-4o-mini"
    agg = ct.for_task("task-1")
    assert abs(agg["estimated_cost_usd"] - 0.0006) < 1e-9


def test_tracker_record_usage_without_model_uses_tier_price():
    ct = CostTracker()
    rec = ct.record_usage(
        task_id="task-2", agent_id="vance", tier="T1", reason="chat.reply",
        in_tokens=1_000, out_tokens=1_000, model_name=None,
    )
    assert abs(rec.estimated_cost_usd - estimate_cost_usd("T1", 1_000, 1_000)) < 1e-9
    assert rec.estimated is True


def test_known_models_cover_core_table():
    """Sanity: the embedded table carries the authoritative named models."""
    for model, expect_in, expect_out in [
        ("gpt-4o-mini", 0.15, 0.60),
        ("gpt-4o", 2.50, 10.00),
        ("claude-sonnet-4-6", 3.00, 15.00),
        ("claude-opus-4", 15.00, 75.00),
    ]:
        # 1M in, 0 out → exactly the input price; 0 in, 1M out → output price.
        assert abs(estimate_usd_for_model(model, 1_000_000, 0) - expect_in) < 1e-9
        assert abs(estimate_usd_for_model(model, 0, 1_000_000) - expect_out) < 1e-9
