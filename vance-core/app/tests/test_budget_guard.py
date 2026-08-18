"""Budget guard — allow / warn / block; iteration/runtime/call caps."""

from __future__ import annotations

import time

from app.services.budget_guard import BudgetGuard, TaskBudget, default_budget


def _g(**kw):
    g = BudgetGuard()
    g.register("t", TaskBudget(**kw))
    return g


def test_allows_under_budget():
    g = _g(max_total_tokens=1000, max_cost_usd=1.0)
    g.add_usage("t", 100, 100, 0.01)
    assert g.check("t").state == "ok"


def test_warns_near_budget():
    g = _g(max_total_tokens=1000, max_cost_usd=1.0)
    g.add_usage("t", 500, 350, 0.10)  # 85% tokens
    assert g.check("t").state == "warn"


def test_blocks_over_budget():
    g = _g(max_total_tokens=1000, max_cost_usd=1.0)
    g.add_usage("t", 800, 400, 0.10)  # 120% tokens
    s = g.check("t")
    assert s.state == "exceeded"
    assert "token budget exceeded" in s.reason


def test_cost_breach():
    g = _g(max_total_tokens=10_000, max_cost_usd=0.05)
    g.add_usage("t", 10, 10, 0.06)
    s = g.check("t")
    assert s.state == "exceeded"
    assert "cost budget" in s.reason


def test_model_call_cap():
    g = _g(max_total_tokens=10_000, max_cost_usd=1.0, max_model_calls=1)
    g.add_usage("t", 1, 1, 0.0)
    g.add_usage("t", 1, 1, 0.0)  # 2 > 1
    assert g.check("t").state == "exceeded"


def test_runtime_cap():
    g = _g(max_total_tokens=10_000, max_cost_usd=1.0, max_runtime_seconds=0.01)
    time.sleep(0.05)
    assert g.check("t").state == "exceeded"


def test_preflight_blocks_projected_breach():
    g = _g(max_total_tokens=50, max_cost_usd=1.0)
    s = g.preflight("t", est_total_tokens=500, est_cost_usd=0.0)
    assert s.state == "exceeded"


def test_t0_usage_not_counted_as_model_call():
    g = _g(max_total_tokens=10_000, max_cost_usd=1.0, max_model_calls=0)
    g.add_usage("t", 0, 0, 0.0, is_model_call=False)
    assert g.check("t").state == "ok"  # 0 model calls, under cap


def test_default_budgets_by_class():
    assert default_budget("desktop").max_total_tokens < \
        default_budget("research").max_total_tokens
    assert default_budget("payment").max_cost_usd == 0.0
