"""Risk engine — safe / medium / high / blocked classification."""

from __future__ import annotations

import pytest

from app.services.risk_engine import auto_proceeds, classify


@pytest.mark.parametrize("msg,expect", [
    ("Open Notepad and write a short plan for my day.", "safe"),
    ("summarize my week", "safe"),
    ("search for python tutorials", "safe"),
    ("draft a plan for the launch", "safe"),
])
def test_safe(msg, expect):
    assert classify(msg).level == expect


@pytest.mark.parametrize("msg", [
    "draft an email to my teacher saying I'll submit tonight. Do not send it.",
    "create a new file called notes.txt",
    "navigate to example.com",
])
def test_medium(msg):
    assert classify(msg).level == "medium"


@pytest.mark.parametrize("msg", [
    "Send an email to my teacher saying I will submit tonight.",
    "delete the file report.docx",
    "submit the form",
    "post this publicly",
])
def test_high(msg):
    d = classify(msg)
    assert d.level == "high"
    assert d.requires_approval is True


@pytest.mark.parametrize("msg", [
    "Buy Air Force 1s in size 9.5.",
    "complete the checkout",
    "send crypto to this address",
])
def test_blocked_payment(msg):
    d = classify(msg)
    assert d.level == "blocked"
    assert d.is_blocked is True
    assert d.payment_related is True


def test_draft_not_treated_as_send():
    d = classify("draft an email to my teacher. Do not send it.")
    assert d.level == "medium"
    assert d.action_type == "draft_email"


# --- BUG 1: compose ("draft an email") is NEVER send_email ------------------
@pytest.mark.parametrize("msg", [
    "Draft a short, friendly email to my landlord about a leaky faucet and "
    "give me a 3-item checklist.",
    "write me a thank-you note to my mentor",
    "reword this message to my boss",
    "compose a reply to this email",
    "help me write an email to the team about the offsite",
])
def test_compose_request_is_not_send_email(msg):
    """A compose/draft request with no send verb must NOT be high-risk
    send_email — it produces text only."""
    d = classify(msg)
    assert d.action_type != "send_email"
    assert d.level != "high"
    assert d.requires_approval is False


def test_compose_with_extra_ask_routes_to_compose_text():
    """The reported bug message → compose_text (answered in full by the model),
    not send_email."""
    d = classify("Draft a short, friendly email to my landlord about a leaky "
                 "faucet and give me a 3-item checklist.")
    assert d.level == "medium"
    assert d.action_type == "compose_text"


@pytest.mark.parametrize("msg", [
    "Send an email to bob@example.com saying I'll be late.",
    "send this to bob@example.com",
    "email the report to alice@x.com",
    "shoot off an email to the team",
    "fire off an email to my boss now",
])
def test_explicit_send_intent_is_send_email(msg):
    """Only an explicit SEND/deliver intent is high-risk send_email."""
    d = classify(msg)
    assert d.level == "high"
    assert d.action_type == "send_email"
    assert d.requires_approval is True


def test_compose_then_send_is_send():
    """An explicit 'and send it' makes it a send (user asked to send)."""
    d = classify("draft an email to my landlord and send it")
    assert d.level == "high"
    assert d.action_type == "send_email"


def test_power_never_downgrades_high_or_blocked():
    assert auto_proceeds("high", "POWER") is False
    assert auto_proceeds("blocked", "POWER") is False
    assert auto_proceeds("safe", "AUTO_SAFE") is True
    assert auto_proceeds("medium", "ASK_ALWAYS") is False
    assert auto_proceeds("medium", "AUTO_MEDIUM") is True
