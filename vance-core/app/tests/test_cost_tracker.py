"""Cost tracker — estimated only, aggregates, no fake exact billing."""

from __future__ import annotations

from app.services.cost_tracker import (
    CostTracker,
    estimate_cost_usd,
    estimate_tokens,
)


def test_estimate_tokens_and_cost():
    assert estimate_tokens("") == 0
    assert estimate_tokens("abcd") == 1
    assert estimate_cost_usd("T0", 1000, 1000) == 0.0
    assert estimate_cost_usd("T2", 1_000_000, 0) == 4.0


def test_record_marks_estimated():
    c = CostTracker()
    r = c.record(task_id="t1", agent_id="vance", tier="T1",
                 reason="plan", in_tokens=100, out_tokens=50)
    assert r.estimated is True
    assert r.total_tokens_estimated == 150
    assert r.estimated_cost_usd > 0


def test_aggregates_per_task_and_session():
    c = CostTracker()
    c.record(task_id="a", agent_id="vance", tier="T1", reason="x",
             in_tokens=10, out_tokens=10)
    c.record(task_id="a", agent_id="iris", tier="T0", reason="y",
             in_tokens=0, out_tokens=0)
    c.record(task_id="b", agent_id="vance", tier="T2", reason="z",
             in_tokens=100, out_tokens=100)
    a = c.for_task("a")
    assert a["calls"] == 2
    assert a["estimated"] is True
    s = c.session()
    assert s["calls"] == 3


def test_telemetry_summary_shape_and_estimated_flag():
    c = CostTracker()
    c.record(task_id="t", agent_id="vance", tier="T1", reason="r",
             in_tokens=10, out_tokens=5)
    t = c.telemetry_summary(86400)
    for k in ("since_seconds", "total_calls", "total_cost_usd",
              "total_tokens_in", "total_tokens_out", "total_cached_in",
              "cache_hit_ratio", "breakdown", "top_expensive"):
        assert k in t
    assert t["estimated"] is True  # never claims exact billing
