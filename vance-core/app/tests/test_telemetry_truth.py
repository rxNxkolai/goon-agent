"""T7: telemetry truth. Real gateway-reported usage lands in the ledgers and
receipts carry the step journal + billing-grade numbers, clearly separated
from estimates.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services.account_budget import ACCOUNT_BUDGET_GUARD
from app.services.budget_guard import BUDGET_GUARD, default_budget
from app.services.openclaw_session import (_parse_usage, normalize_event,
                                           record_real_usage)
from app.services.receipt_builder import build_receipt
from app.services.task_store import TASK_STORE


@pytest.fixture()
def _isolated_singleton():
    prev_persist = ACCOUNT_BUDGET_GUARD._persist_enabled
    prev_loaded = ACCOUNT_BUDGET_GUARD._persisted_loaded
    ACCOUNT_BUDGET_GUARD._persist_enabled = False
    ACCOUNT_BUDGET_GUARD._persisted_loaded = True
    ACCOUNT_BUDGET_GUARD.reset()
    yield ACCOUNT_BUDGET_GUARD
    ACCOUNT_BUDGET_GUARD.reset()
    ACCOUNT_BUDGET_GUARD._persist_enabled = prev_persist
    ACCOUNT_BUDGET_GUARD._persisted_loaded = prev_loaded


# --- _parse_usage shapes -----------------------------------------------------


def test_parse_usage_snake_case_usage_block():
    u = _parse_usage({"usage": {"input_tokens": 120, "output_tokens": 40,
                                "cost_usd": 0.0021}})
    assert u == {"estimated": False, "tokens_in": 120, "tokens_out": 40,
                 "cost_usd": 0.0021}


def test_parse_usage_camel_case_top_level():
    u = _parse_usage({"inputTokens": 10, "outputTokens": 5})
    assert u["estimated"] is False
    assert u["tokens_in"] == 10 and u["tokens_out"] == 5
    assert "cost_usd" not in u


def test_parse_usage_tokens_in_out():
    u = _parse_usage({"tokens": {"in": 7, "out": 3}})
    assert u["estimated"] is False and u["tokens_in"] == 7


def test_parse_usage_junk_stays_estimated():
    assert _parse_usage({"usage": {"t": 1}}) == {"estimated": True}
    assert _parse_usage({"cost": "lots"}) == {"estimated": True}


def test_normalize_event_carries_real_usage():
    n = normalize_event("agent", {"stream": "tool",
                                  "data": {"name": "browser", "phase": "end"},
                                  "usage": {"input_tokens": 50,
                                            "output_tokens": 20,
                                            "cost_usd": 0.001}})
    assert n is not None
    assert n["usage"]["estimated"] is False
    assert n["usage"]["tokens_in"] == 50


def test_normalize_event_legacy_shape_unchanged():
    n = normalize_event("agent", {"message": "thinking", "usage": {"t": 1}})
    assert n is not None and n["usage"] == {"estimated": True}


# --- record_real_usage into the ledgers --------------------------------------


def test_record_real_usage_feeds_ledgers_and_journal(_isolated_singleton):
    t = BackendTask(user_prompt="x", status="running")
    TASK_STORE.create(t)
    BUDGET_GUARD.register(t.id, default_budget("general"))
    record_real_usage(t.id, {"tokens_in": 1200, "tokens_out": 300,
                             "cost_usd": 0.0042})
    snap = BUDGET_GUARD.snapshot(t.id)
    assert snap["tokens_in"] == 1200 and snap["tokens_out"] == 300
    assert snap["cost_usd"] == 0.0042
    assert _isolated_singleton.month_total("local") == 0.0042
    steps = TASK_STORE.steps(t.id)
    usage_steps = [s for s in steps if s["kind"] == "usage"]
    assert len(usage_steps) == 1
    assert usage_steps[0]["tokens_in"] == 1200
    assert usage_steps[0]["cost_usd"] == 0.0042


def test_record_real_usage_pauses_nightshift_at_cap(tmp_path, monkeypatch,
                                                    _isolated_singleton):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "0.001")
    from app.services import autonomy_killswitch as ks
    t = BackendTask(user_prompt="x", status="running")
    TASK_STORE.create(t)
    BUDGET_GUARD.register(t.id, default_budget("general"))
    try:
        record_real_usage(t.id, {"tokens_in": 100, "tokens_out": 100,
                                 "cost_usd": 0.5})
        assert ks.paused() is True
        assert ks.status().get("reason") == "monthly_cap"
    finally:
        ks.resume_all()


# --- receipts carry steps + real usage ---------------------------------------


def test_receipt_includes_steps_and_usage_real(_isolated_singleton):
    t = BackendTask(user_prompt="do the thing", status="succeeded",
                    status_reason="completed")
    TASK_STORE.create(t)
    BUDGET_GUARD.register(t.id, default_budget("general"))
    record_real_usage(t.id, {"tokens_in": 500, "tokens_out": 250,
                             "cost_usd": 0.002})
    record_real_usage(t.id, {"tokens_in": 100, "tokens_out": 50,
                             "cost_usd": 0.001})
    r = build_receipt(t.id)
    assert r is not None
    assert r["usage_real"]["present"] is True
    assert r["usage_real"]["tokens_in"] == 600
    assert r["usage_real"]["tokens_out"] == 300
    assert r["usage_real"]["cost_usd"] == 0.003
    assert any(s["kind"] == "usage" for s in r["steps"])


def test_receipt_without_real_usage_is_honest():
    t = BackendTask(user_prompt="plain", status="succeeded")
    TASK_STORE.create(t)
    r = build_receipt(t.id)
    assert r is not None
    assert r["usage_real"]["present"] is False
    assert r["tokens_and_cost"]["estimated"] is True
