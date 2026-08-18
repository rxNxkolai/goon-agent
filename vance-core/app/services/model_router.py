"""Model router — T0/T1/T2 tier selection (TOKEN_OPTIMIZATION_PLAN).

Pure decision logic, provider-neutral (no live provider wired). Picks the
**cheapest** tier that fits. Deterministic intents → **T0 (no LLM, $0)**.
Routing NEVER overrides safety: a blocked action stays blocked and a
high-risk action still routes but still requires approval downstream.

Rules:
  * never T2 by default; escalate only when ambiguous/retry AND allowed
  * blocked → T0 (don't waste reasoning on something with no path)
  * deterministic single-action intents → T0
  * agent `model_tier` caps the ceiling unless escalation is allowed
"""

from __future__ import annotations

from dataclasses import dataclass

from typing import TYPE_CHECKING

from app.services.cost_tracker import estimate_cost_usd, estimate_tokens
from app.services.prompt_loader import PROMPT_LOADER

if TYPE_CHECKING:  # observability-only field; runtime import is lazy (no cycle)
    from app.services.model_provider import ProviderResolution

ModelTier = str  # "T0" | "T1" | "T2"

# Deterministic intents handled with no LLM round-trip at all.
_T0_INTENTS = {
    "open_notepad", "notepad_write", "notepad", "payment_blocked",
    "draft_email", "draft", "research_only", "open_app_other",
}
_TIER_ORDER = {"T0": 0, "T1": 1, "T2": 2}


@dataclass
class RouteDecision:
    tier: ModelTier
    model_name: str | None
    reason: str
    llm_required: bool
    est_input_tokens: int
    est_output_tokens: int
    est_cost_usd: float
    prompt_name: str | None = None
    prompt_version: int | None = None
    # P6.1: observability-only — the resolved Vance-native provider/model for
    # this decision. Does NOT affect tier/cost/token outcomes. Defaults None so
    # any existing construction stays valid; `route()` attaches it.
    provider_resolution: "ProviderResolution | None" = None


def _cap(tier: str, ceiling: str, allow_escalation: bool) -> str:
    if allow_escalation:
        return tier
    return tier if _TIER_ORDER[tier] <= _TIER_ORDER.get(ceiling, 1) else ceiling


def route(
    *,
    intent: str,
    risk_level: str,
    message: str = "",
    agent_model_tier: str = "T1",
    context_chars: int = 0,
    retry: int = 0,
    allow_escalation: bool = True,
    mode: str = "default",
) -> RouteDecision:
    """Tier routing (unchanged) + attach the Vance-native provider resolution.

    The tier/cost/token decision is identical to before; `route_to_provider`
    only *labels* which provider/model that tier resolves to (today: OpenClaw),
    so the choice is observable. `mode` is accepted for future per-mode routing
    and is currently pass-through (no behavior change)."""
    decision = _route_raw(
        intent=intent, risk_level=risk_level, message=message,
        agent_model_tier=agent_model_tier, context_chars=context_chars,
        retry=retry, allow_escalation=allow_escalation,
    )
    try:
        from app.services.model_provider import route_to_provider
        decision.provider_resolution = route_to_provider(decision, mode=mode)
    except Exception:  # noqa: BLE001 — observability must never break routing
        decision.provider_resolution = None
    return decision


def _route_raw(
    *,
    intent: str,
    risk_level: str,
    message: str = "",
    agent_model_tier: str = "T1",
    context_chars: int = 0,
    retry: int = 0,
    allow_escalation: bool = True,
) -> RouteDecision:
    # 1. Blocked → no model spend (safety already decided).
    if risk_level == "blocked" or intent == "payment_blocked":
        return RouteDecision("T0", None, "blocked action — no model spend",
                             False, 0, 0, 0.0)

    # 2. Deterministic intents → T0, no LLM.
    if intent in _T0_INTENTS:
        return RouteDecision("T0", None,
                             f"deterministic intent '{intent}' — no LLM round-trip",
                             False, 0, 0, 0.0)

    # 3. Ambiguous / general → T1, escalate to T2 only if needed + allowed.
    tier = "T1"
    reason = "general task — cheap tier"
    big_context = context_chars > 16_000
    if (retry > 0 or big_context) and allow_escalation:
        tier = "T2"
        reason = ("recovery/large-context — strong tier"
                  if retry else "large context — strong tier")
    tier = _cap(tier, agent_model_tier, allow_escalation)

    prompt = PROMPT_LOADER.load("planner" if tier == "T2" else "router")
    in_tok = estimate_tokens(prompt.body) + estimate_tokens(message) + (context_chars + 3) // 4
    out_tok = 256 if tier == "T2" else 96
    return RouteDecision(
        tier=tier, model_name=f"vance-{tier.lower()}-neutral", reason=reason,
        llm_required=True, est_input_tokens=in_tok, est_output_tokens=out_tok,
        est_cost_usd=estimate_cost_usd(tier, in_tok, out_tok),
        prompt_name=prompt.name, prompt_version=prompt.version,
    )


def status() -> dict:
    return {"ok": True, "tiers": ["T0", "T1", "T2"],
            "default_non_deterministic": "T1",
            "t2_only_when": "ambiguous|retry|large-context AND escalation allowed",
            "never_t2_by_default": True}
