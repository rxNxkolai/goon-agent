"""Approval policy — autonomy-mode-aware decision thresholds.

Modes (escalating autonomy):
  - strict: every medium- and high-risk action requires explicit approval.
  - balanced: high-risk requires approval; medium auto-approved unless
    payment-related; low auto-approved.
  - scoped_autonomy: only payment/send/delete and explicitly tagged
    high-risk require approval; everything else auto-approved if inside
    declared caps.
  - full_autonomy_with_caps: caller has waived approval prompts but the
    HARD CAPS (payment hard-block, blocked categories, per-task budget
    cap) remain authoritative. High-risk actions still log to the
    timeline; payment execution stays disabled at the policy layer.

The hard rules — payment hard-block, send/delete guarding, and risk-engine
classification — remain authoritative across ALL modes. Modes only adjust
the threshold at which an action SOLICITS user approval, never the limits
of what the runtime is willing to do.
"""

from __future__ import annotations

import os
import threading
from dataclasses import dataclass
from typing import Literal

ApprovalMode = Literal["strict", "balanced", "scoped_autonomy",
                       "full_autonomy_with_caps"]

_SUPPORTED: tuple[ApprovalMode, ...] = (
    "strict", "balanced", "scoped_autonomy", "full_autonomy_with_caps",
)

# Risk levels emitted by risk_engine.
_HIGH = "high"
_MEDIUM = "medium"
_LOW = "low"


@dataclass
class ApprovalDecision:
    requires_approval: bool
    reason: str
    mode: ApprovalMode


class ApprovalPolicy:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        # Default to strict; can be lifted via set_mode (dev/test) or env.
        env_mode = os.environ.get("VANCE_APPROVAL_MODE", "").strip().lower()
        self._mode: ApprovalMode = (
            env_mode if env_mode in _SUPPORTED else "strict"  # type: ignore[assignment]
        )

    def mode(self) -> ApprovalMode:
        with self._lock:
            return self._mode

    def set_mode(self, mode: ApprovalMode) -> ApprovalMode:
        if mode not in _SUPPORTED:
            raise ValueError(f"unsupported approval mode: {mode}")
        with self._lock:
            self._mode = mode
            return self._mode

    def decide(self, *, risk_level: str, payment_related: bool,
               send_or_delete: bool) -> ApprovalDecision:
        """Return whether the action requires approval under the current
        mode. The HARD gates (payment-policy + risk_engine block) are
        evaluated UPSTREAM and not bypassable by mode."""
        mode = self.mode()
        # Payment-related actions never auto-approve below full_autonomy.
        # Even in full_autonomy_with_caps, payment EXECUTION is disabled at
        # payment_policy; mode only governs whether to PROMPT.
        if payment_related and mode != "full_autonomy_with_caps":
            return ApprovalDecision(True, "payment_related", mode)
        if send_or_delete and mode == "strict":
            return ApprovalDecision(True, "send_or_delete_strict", mode)

        if mode == "strict":
            req = risk_level in (_MEDIUM, _HIGH)
            return ApprovalDecision(req, f"strict_{risk_level}", mode)
        if mode == "balanced":
            req = risk_level == _HIGH
            return ApprovalDecision(req, f"balanced_{risk_level}", mode)
        if mode == "scoped_autonomy":
            # Only the explicit gates above + risk=high
            req = risk_level == _HIGH or send_or_delete
            return ApprovalDecision(req, f"scoped_autonomy_{risk_level}", mode)
        # full_autonomy_with_caps: caps still apply at payment_policy,
        # but per this mode no approval prompt is solicited.
        return ApprovalDecision(False, "full_autonomy_with_caps", mode)

    def status(self) -> dict:
        return {
            "current_mode": self.mode(),
            "supported_future_modes": list(_SUPPORTED),
            "hard_gates_authoritative": [
                "payment_policy.execution_enabled",
                "risk_engine.block",
                "budget_guard.over_cap",
            ],
        }


APPROVAL_POLICY = ApprovalPolicy()
