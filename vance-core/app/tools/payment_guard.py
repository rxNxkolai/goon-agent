"""Tool-layer re-export of the payment guard.

Single source of truth lives in `app.services.payment_guard`. This
re-export exists so tool wrappers import the guard from the tool layer
without duplicating policy. There is intentionally NO payment execution
function in this module either.
"""

from __future__ import annotations

from app.services.payment_guard import (
    PaymentDecision,
    assert_no_execution,
    classify_payment,
)

__all__ = ["PaymentDecision", "classify_payment", "assert_no_execution"]
