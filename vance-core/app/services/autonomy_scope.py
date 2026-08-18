"""Autonomy scope: the Governor's per-automation permission envelope.

An AutonomyScope declares what an unattended run may do without asking:
which approval mode it operates under, which risk_engine action types are
explicitly allowlisted, its per-run budget, daily run cap, local-time
window, model tier, and notification level.

scope_allows() is the single pure decision function. Hard rules, never
weakened by any mode or allowlist:

  * payment_related actions are never allowed (payment hard-block).
  * risk level "blocked" is never allowed.
  * high risk is allowed only when the action_type is explicitly in the
    allowlist AND the mode is scoped_autonomy or full_autonomy_with_caps.
  * send_or_delete actions require an explicit allowlist entry in every
    mode, and never auto-proceed in strict or balanced.
  * outside the declared local-time window nothing is allowed.
  * unknown risk levels fail closed.

The kill switch is checked by callers (run_automation), not here: this
module stays pure so it can be unit-tested with frozen timestamps.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field

from app.config import _truthy
from app.services.approval_policy import _SUPPORTED

_MODEL_TIERS = ("eco_local", "standard_cloud")
_NOTIFY_LEVELS = ("always", "meaningful", "never")

_DEFAULT_COST = 0.10
_MIN_COST = 0.01
_DEFAULT_RUNS_PER_DAY = 5


@dataclass
class AutonomyScope:
    mode: str = "strict"                     # one of approval_policy._SUPPORTED
    action_allowlist: list[str] = field(default_factory=list)  # risk_engine action_type strings
    max_cost_usd_per_run: float = _DEFAULT_COST
    max_runs_per_day: int = _DEFAULT_RUNS_PER_DAY
    window_start_hour: int | None = None     # local hours, None = always
    window_end_hour: int | None = None
    model_tier: str = "eco_local"            # eco_local | standard_cloud
    notify: str = "meaningful"               # always | meaningful | never


DEFAULT_STRICT = AutonomyScope()


def scopes_enabled() -> bool:
    """Feature flag for the whole Governor scope layer. Default OFF."""
    return _truthy("VANCE_AUTONOMY_SCOPES_ENABLED")


def _clamp_hour(value) -> int | None:
    """Coerce a window hour: numeric values clamp into 0..23, anything
    else (including None) means no bound."""
    if value is None:
        return None
    try:
        hour = int(value)
    except (TypeError, ValueError):
        return None
    return min(23, max(0, hour))


def scope_from_dict(d: dict | None) -> AutonomyScope:
    """Build a scope from an untrusted dict (task metadata, seed files).

    Tolerant by design: unknown keys are ignored, junk values fall back to
    safe defaults, budgets clamp to a 0.01 floor, negative daily caps clamp
    to 0 (the automation then never fires, honestly), and a junk mode falls
    back to strict. Never raises.
    """
    if not isinstance(d, dict):
        return AutonomyScope()
    mode = str(d.get("mode", "strict")).strip().lower()
    if mode not in _SUPPORTED:
        mode = "strict"
    raw_allow = d.get("action_allowlist")
    allowlist = ([a for a in raw_allow if isinstance(a, str)]
                 if isinstance(raw_allow, list) else [])
    try:
        cost = float(d.get("max_cost_usd_per_run", _DEFAULT_COST))
    except (TypeError, ValueError):
        cost = _DEFAULT_COST
    if not math.isfinite(cost):
        cost = _DEFAULT_COST
    cost = max(_MIN_COST, cost)
    try:
        runs = int(d.get("max_runs_per_day", _DEFAULT_RUNS_PER_DAY))
    except (TypeError, ValueError):
        runs = _DEFAULT_RUNS_PER_DAY
    runs = max(0, runs)
    tier = d.get("model_tier")
    if tier not in _MODEL_TIERS:
        tier = "eco_local"
    notify = d.get("notify")
    if notify not in _NOTIFY_LEVELS:
        notify = "meaningful"
    return AutonomyScope(
        mode=mode,
        action_allowlist=allowlist,
        max_cost_usd_per_run=cost,
        max_runs_per_day=runs,
        window_start_hour=_clamp_hour(d.get("window_start_hour")),
        window_end_hour=_clamp_hour(d.get("window_end_hour")),
        model_tier=tier,
        notify=notify,
    )


def _within_window(scope: AutonomyScope, now_ts: float | None) -> bool:
    """Local-time window check. Active only when BOTH hours are set.
    start < end is a same-day window, start > end wraps midnight, and
    start == end degenerates to always."""
    start, end = scope.window_start_hour, scope.window_end_hour
    if start is None or end is None:
        return True
    if start == end:
        return True
    hour = time.localtime(time.time() if now_ts is None else now_ts).tm_hour
    if start < end:
        return start <= hour < end
    return hour >= start or hour < end


def scope_allows(scope: AutonomyScope, *, risk_level: str, action_type: str,
                 payment_related: bool, send_or_delete: bool,
                 now_ts: float | None = None) -> tuple[bool, str]:
    """Decide whether an action may auto-proceed under this scope.

    Returns (allowed, reason) with a short snake_case reason. The kill
    switch is the caller's responsibility (it is process-wide, not
    per-scope). Decision order: payment hard-block, risk blocked, time
    window, send_or_delete gates, then per-mode risk thresholds.
    """
    if scope is None:
        scope = DEFAULT_STRICT
    if payment_related:
        return (False, "payment_hard_block")
    if risk_level == "blocked":
        return (False, "risk_blocked")
    if not _within_window(scope, now_ts):
        return (False, "outside_time_window")
    mode = scope.mode if scope.mode in _SUPPORTED else "strict"
    allowlisted = action_type in scope.action_allowlist
    if send_or_delete:
        if not allowlisted:
            return (False, "send_or_delete_not_allowlisted")
        if mode in ("strict", "balanced"):
            return (False, "send_or_delete_requires_scoped_mode")
    if risk_level == "safe":
        return (True, f"{mode}_safe")
    if risk_level == "medium":
        if mode == "strict":
            return (False, "strict_requires_approval")
        return (True, f"{mode}_medium")
    if risk_level == "high":
        if mode in ("strict", "balanced"):
            return (False, f"{mode}_requires_approval")
        if allowlisted:
            return (True, "high_allowlisted")
        return (False, "high_not_allowlisted")
    return (False, "unknown_risk_level")
