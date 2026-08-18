"""Approval policy unit tests — mode-aware approval decisions.

Hard gates (payment hard-block, risk-engine block, budget over-cap) live
upstream of this layer and are tested in their own modules. This test
only verifies the mode-threshold logic.
"""

from __future__ import annotations

from app.services.approval_policy import ApprovalPolicy


def _policy(mode: str) -> ApprovalPolicy:
    p = ApprovalPolicy()
    p.set_mode(mode)  # type: ignore[arg-type]
    return p


def test_strict_requires_approval_for_medium_and_high():
    p = _policy("strict")
    assert p.decide(risk_level="high", payment_related=False,
                    send_or_delete=False).requires_approval is True
    assert p.decide(risk_level="medium", payment_related=False,
                    send_or_delete=False).requires_approval is True
    assert p.decide(risk_level="low", payment_related=False,
                    send_or_delete=False).requires_approval is False


def test_balanced_auto_approves_medium_low():
    p = _policy("balanced")
    assert p.decide(risk_level="high", payment_related=False,
                    send_or_delete=False).requires_approval is True
    assert p.decide(risk_level="medium", payment_related=False,
                    send_or_delete=False).requires_approval is False
    assert p.decide(risk_level="low", payment_related=False,
                    send_or_delete=False).requires_approval is False


def test_scoped_autonomy_gates_send_delete_and_high_risk():
    p = _policy("scoped_autonomy")
    assert p.decide(risk_level="high", payment_related=False,
                    send_or_delete=False).requires_approval is True
    assert p.decide(risk_level="low", payment_related=False,
                    send_or_delete=True).requires_approval is True
    assert p.decide(risk_level="medium", payment_related=False,
                    send_or_delete=False).requires_approval is False


def test_payment_related_requires_approval_below_full_autonomy():
    for mode in ("strict", "balanced", "scoped_autonomy"):
        p = _policy(mode)
        d = p.decide(risk_level="low", payment_related=True,
                     send_or_delete=False)
        assert d.requires_approval is True
        assert d.reason == "payment_related"


def test_full_autonomy_with_caps_does_not_prompt():
    p = _policy("full_autonomy_with_caps")
    # Even high-risk doesn't prompt under this mode — but the upstream
    # payment_policy.execution_enabled is still False, so payment EXECUTION
    # itself remains blocked (tested in payment_guard tests).
    assert p.decide(risk_level="high", payment_related=True,
                    send_or_delete=True).requires_approval is False


def test_status_exposes_supported_modes_and_hard_gates():
    p = _policy("strict")
    s = p.status()
    assert s["current_mode"] == "strict"
    assert "full_autonomy_with_caps" in s["supported_future_modes"]
    assert any("payment_policy" in g for g in s["hard_gates_authoritative"])


def test_unsupported_mode_rejected():
    p = ApprovalPolicy()
    import pytest
    with pytest.raises(ValueError):
        p.set_mode("yolo")  # type: ignore[arg-type]
