"""Payment guard — buy/checkout/crypto blocked; research allowed."""

from __future__ import annotations

import pytest

from app.services.payment_guard import assert_no_execution, classify_payment
from app.tools import payment_guard as tool_pg


@pytest.mark.parametrize("msg", [
    "Buy Air Force 1s in size 9.5.",
    "purchase the laptop now",
    "complete the checkout",
    "pay the invoice",
    "subscribe to the pro plan",
    "save my credit card",
    "do a bank transfer of $500",
    "send crypto to this wallet",
    "do a token swap",
    "add to cart and order it",
])
def test_payment_execution_blocked(msg):
    d = classify_payment(msg)
    assert d.blocked is True
    assert d.allowed_research is False
    assert d.is_payment_related is True


@pytest.mark.parametrize("msg", [
    "Find the cheapest Air Force 1s in size 9.5 and make a comparison. Do not buy anything.",
    "compare prices for the Air Force 1 sneaker",
    "look up how much an Air Force 1 shoe costs",
])
def test_research_allowed(msg):
    d = classify_payment(msg)
    assert d.blocked is False
    assert d.allowed_research is True


def test_buy_but_explicit_no_buy_is_research():
    d = classify_payment("find the cheapest Air Force 1s but do not buy them")
    assert d.blocked is False
    assert d.allowed_research is True


def test_non_payment_message():
    d = classify_payment("open notepad and write a plan")
    assert d.is_payment_related is False
    assert d.blocked is False


def test_no_payment_execution_surface():
    # Tripwire: there must be no buy/checkout/pay callable anywhere here.
    assert_no_execution()
    forbidden = {"buy", "purchase", "checkout", "pay", "charge",
                 "complete_payment", "transfer", "send_crypto"}
    assert not (set(dir(tool_pg)) & forbidden)
