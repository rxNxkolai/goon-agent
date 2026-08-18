"""Model router — cheapest-tier selection, no T2 by default, safety-safe."""

from __future__ import annotations

from app.services import model_router


def test_deterministic_intents_are_t0_no_llm():
    for intent in ("open_notepad", "notepad_write", "draft_email",
                   "research_only", "payment_blocked"):
        d = model_router.route(intent=intent, risk_level="safe")
        assert d.tier == "T0"
        assert d.llm_required is False
        assert d.est_cost_usd == 0.0


def test_blocked_never_spends_model():
    d = model_router.route(intent="general", risk_level="blocked")
    assert d.tier == "T0"
    assert d.llm_required is False


def test_general_defaults_to_t1_not_t2():
    d = model_router.route(intent="general", risk_level="safe", message="do a thing")
    assert d.tier == "T1"
    assert d.llm_required is True
    assert d.est_input_tokens > 0


def test_escalates_to_t2_only_on_retry_or_big_context_when_allowed():
    retry = model_router.route(intent="general", risk_level="safe", retry=1)
    assert retry.tier == "T2"
    big = model_router.route(intent="general", risk_level="safe",
                             context_chars=20_000)
    assert big.tier == "T2"
    # escalation disallowed → capped at agent tier
    capped = model_router.route(intent="general", risk_level="safe", retry=2,
                                agent_model_tier="T1", allow_escalation=False)
    assert capped.tier == "T1"


def test_high_risk_routes_but_does_not_bypass_safety():
    d = model_router.route(intent="general", risk_level="high", message="send email")
    # routing returns a tier; it does NOT mark the action allowed.
    assert d.tier in {"T1", "T2"}
    assert "bypass" not in d.reason.lower()
