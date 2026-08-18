"""Tests for the per-account monthly budget guard.

This is the pay-as-you-go safety gap: budget_guard.py only caps per-task
spend, with no per-account or monthly aggregate. AccountBudgetGuard adds a
pure, configurable monthly cap that is DISABLED BY DEFAULT (cap <= 0 means
unlimited) so it can never block existing users unless a cap is configured.
"""
from __future__ import annotations

from app.services.account_budget import (
    AccountBudgetGuard,
    AccountBudgetVerdict,
    check_account_month,
    current_month,
    default_monthly_cap_usd,
)


# --- pure verdict function -------------------------------------------------

def test_disabled_when_cap_zero_allows_everything():
    v = check_account_month("acct", month_total_usd=999.0,
                            incoming_cost_usd=999.0, cap_usd=0.0)
    assert v.verdict == "allow"
    assert v.enabled is False


def test_disabled_when_cap_negative():
    v = check_account_month("acct", month_total_usd=10.0,
                            incoming_cost_usd=10.0, cap_usd=-1.0)
    assert v.verdict == "allow"
    assert v.enabled is False


def test_under_threshold_allows():
    # projected 5.0 / 100 = 5% → allow
    v = check_account_month("acct", month_total_usd=4.0,
                            incoming_cost_usd=1.0, cap_usd=100.0)
    assert v.verdict == "allow"
    assert v.enabled is True


def test_warn_at_80_percent():
    # projected 80 / 100 = 80% → warn
    v = check_account_month("acct", month_total_usd=79.0,
                            incoming_cost_usd=1.0, cap_usd=100.0)
    assert v.verdict == "warn"


def test_just_below_warn_still_allows():
    # projected 79.99 / 100 < 80% → allow
    v = check_account_month("acct", month_total_usd=79.0,
                            incoming_cost_usd=0.98, cap_usd=100.0)
    assert v.verdict == "allow"


def test_block_at_100_percent():
    # projected exactly at cap → block (>= 100%)
    v = check_account_month("acct", month_total_usd=99.0,
                            incoming_cost_usd=1.0, cap_usd=100.0)
    assert v.verdict == "block"


def test_block_over_cap():
    v = check_account_month("acct", month_total_usd=120.0,
                            incoming_cost_usd=5.0, cap_usd=100.0)
    assert v.verdict == "block"
    assert "monthly" in v.reason.lower()


# --- stateful guard --------------------------------------------------------

def test_guard_disabled_by_default_never_blocks():
    g = AccountBudgetGuard()  # no cap configured → unlimited
    for _ in range(100):
        v = g.add_and_check("acct", incoming_cost_usd=1000.0)
        assert v.verdict == "allow"
        assert v.enabled is False


def test_guard_accumulates_per_account_and_month():
    g = AccountBudgetGuard(cap_usd=10.0)
    m = current_month()
    g.add_and_check("a", incoming_cost_usd=4.0, month=m)
    v = g.add_and_check("a", incoming_cost_usd=4.0, month=m)  # 8/10 = 80%
    assert v.verdict == "warn"
    v2 = g.add_and_check("a", incoming_cost_usd=3.0, month=m)  # 11/10 → block
    assert v2.verdict == "block"


def test_guard_isolates_accounts():
    g = AccountBudgetGuard(cap_usd=10.0)
    m = current_month()
    g.add_and_check("a", incoming_cost_usd=9.0, month=m)
    # different account starts fresh
    v = g.add_and_check("b", incoming_cost_usd=1.0, month=m)
    assert v.verdict == "allow"


def test_guard_isolates_months():
    g = AccountBudgetGuard(cap_usd=10.0)
    g.add_and_check("a", incoming_cost_usd=9.0, month="2026-05")
    v = g.add_and_check("a", incoming_cost_usd=1.0, month="2026-06")
    assert v.verdict == "allow"


def test_peek_does_not_mutate_ledger():
    g = AccountBudgetGuard(cap_usd=10.0)
    m = current_month()
    g.add_and_check("a", incoming_cost_usd=5.0, month=m)
    v1 = g.peek("a", incoming_cost_usd=2.0, month=m)  # would be 7/10 = 70%
    v2 = g.peek("a", incoming_cost_usd=2.0, month=m)  # same, peek is read-only
    assert v1.verdict == v2.verdict == "allow"
    assert g.month_total("a", month=m) == 5.0


def test_block_offer_is_advisory_only_carries_numbers():
    g = AccountBudgetGuard(cap_usd=2.0)
    m = current_month()
    v = g.add_and_check("a", incoming_cost_usd=5.0, month=m)
    assert v.verdict == "block"
    assert v.cap_usd == 2.0
    assert v.projected_usd == 5.0
    assert v.account_id == "a"


def test_default_monthly_cap_env_override(monkeypatch):
    monkeypatch.delenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", raising=False)
    assert default_monthly_cap_usd() == 0.0  # disabled by default
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "25.50")
    assert default_monthly_cap_usd() == 25.50


def test_guard_reads_env_default_when_cap_not_passed(monkeypatch):
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "10")
    g = AccountBudgetGuard()  # picks up env
    m = current_month()
    v = g.add_and_check("a", incoming_cost_usd=11.0, month=m)
    assert v.verdict == "block"
    assert v.enabled is True


def test_verdict_is_dataclass_serialisable():
    v = check_account_month("acct", month_total_usd=1.0,
                            incoming_cost_usd=1.0, cap_usd=100.0)
    assert isinstance(v, AccountBudgetVerdict)
    d = v.to_dict()
    assert d["verdict"] == "allow"
    assert d["account_id"] == "acct"
    assert "projected_usd" in d
