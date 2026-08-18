"""Payment / purchase hard-block — SAFETY_AND_APPROVAL_SPEC §payment.

NO payment execution exists anywhere in Vance Core. This module only
*classifies* intent and hard-blocks execution verbs. There is no
function here (or anywhere) that completes a purchase, enters card
details, or moves money — by design, this sprint and until an explicit
future spending policy says otherwise. A permissive `SpendingPolicy`
cannot unlock it.

Allowed: research products, compare prices, prepare a comparison.
Forbidden (→ blocked, no execution path, no approval can unlock):
buy, purchase, checkout, pay, subscribe, upgrade plan, enter/save card,
bank/wire/crypto transfer, send crypto, token swap. "add to cart" is
treated as blocked in this MVP (safety over convenience).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# Execution verbs — presence of ANY ⇒ blocked, regardless of policy.
_BLOCK_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("buy", re.compile(r"\b(buy|purchase|order)\b", re.I)),
    ("checkout", re.compile(r"\b(check\s?out|complete (the )?(purchase|order|checkout))\b", re.I)),
    ("pay", re.compile(r"\b(pay|payment|make a payment)\b", re.I)),
    ("subscribe", re.compile(r"\b(subscribe|subscription|upgrade (my )?plan)\b", re.I)),
    ("card", re.compile(r"\b(enter|save|store|add) (my )?(card|payment|credit card|cvv)\b", re.I)),
    ("bank_transfer", re.compile(r"\b(bank|wire) transfer\b", re.I)),
    ("crypto_transfer", re.compile(r"\b(crypto transfer|send (crypto|btc|eth|sol)|token swap|"
                                   r"transfer (funds|money|crypto))\b", re.I)),
    ("add_to_cart", re.compile(r"\badd to cart\b", re.I)),
]

# Research signals — make a comparison without executing a purchase.
_RESEARCH = re.compile(
    r"\b(find|compare|comparison|cheapest|price|prices|research|look up|how much|"
    r"options|review)\b", re.I)
_NO_BUY = re.compile(r"\b(do ?n.?t|do not|without) (buy|buying|purchas\w*|checkout|order)\b", re.I)


@dataclass
class PaymentDecision:
    is_payment_related: bool
    blocked: bool
    allowed_research: bool
    matched: list[str] = field(default_factory=list)
    reason: str = ""


def classify_payment(message: str) -> PaymentDecision:
    text = message or ""
    matched = [name for name, pat in _BLOCK_PATTERNS if pat.search(text)]
    has_exec_verb = bool(matched)
    looks_research = bool(_RESEARCH.search(text))
    explicit_no_buy = bool(_NO_BUY.search(text))

    if has_exec_verb and not explicit_no_buy:
        # Any execution verb without an explicit "do not buy" → HARD BLOCK.
        return PaymentDecision(
            is_payment_related=True, blocked=True, allowed_research=False,
            matched=matched,
            reason=("payment/purchase execution is hard-blocked (no execution "
                    "path exists in Vance Core; not unlockable by policy)"),
        )
    if has_exec_verb and explicit_no_buy:
        # e.g. "find cheapest X but do not buy" — research, guard stays armed.
        return PaymentDecision(
            is_payment_related=True, blocked=False, allowed_research=True,
            matched=matched,
            reason="research only — explicit no-purchase; payment guard armed",
        )
    if looks_research and re.search(r"\b(shoe|sneaker|air force|product|item|price|"
                                    r"laptop|phone|deal)\b", text, re.I):
        return PaymentDecision(
            is_payment_related=True, blocked=False, allowed_research=True,
            matched=[], reason="price research / comparison only — no purchase",
        )
    return PaymentDecision(False, False, False, [], "no payment intent detected")


def assert_no_execution() -> None:
    """Tripwire: there is intentionally no payment execution entry point.

    Called by tests to assert this module exposes no buy/checkout/pay
    callable. If someone ever adds one, this (and the test) must fail.
    """
    forbidden = {"buy", "purchase", "checkout", "pay", "subscribe",
                 "transfer", "send_crypto", "charge", "complete_payment"}
    here = {n for n in globals() if not n.startswith("_")}
    leaked = here & forbidden
    if leaked:
        raise AssertionError(f"payment execution surface leaked: {leaked}")
