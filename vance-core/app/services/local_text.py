"""Local/eco TEXT routing (Slice A) — the thin execution path for low-risk text.

Only LOW-RISK TEXT intents (summarize / plan_text / extract) are eligible to run
on the local Ollama provider. Everything else, and any failure, falls back to
OpenClaw (the safe default). Honest by construction:
  * Ollama is used ONLY when the route is eligible AND the adapter is available
    (flag on + daemon reachable + a usable local model).
  * On any local failure the result is an honest fallback marker — this path
    NEVER fabricates text and NEVER runs browser/tool/payment/email actions.
A small ledger records (provider, model, tier, est cost, ok) per call — names
and counts only, never the prompt content — for diagnostics/receipts.
"""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Any

from app.services import model_router
from app.services.model_provider import Provider, route_to_provider

# Low-risk, text-only intents that MAY run locally. Tool/agentic/browser/payment
# intents are intentionally absent — they always go through OpenClaw.
ELIGIBLE_INTENTS = ("summarize", "plan_text", "extract")

_LEDGER: deque[dict[str, Any]] = deque(maxlen=25)
_LOCK = threading.RLock()


def _record(entry: dict[str, Any]) -> None:
    with _LOCK:
        _LEDGER.append(entry)


def _ledger_snapshot() -> list[dict[str, Any]]:
    with _LOCK:
        return list(_LEDGER)


def is_eligible(intent: str) -> bool:
    return intent in ELIGIBLE_INTENTS


def run_quick_text(intent: str, prompt: str, *, mode: str | None = None,
                   system: str | None = None) -> dict[str, Any]:
    """Resolve + run a low-risk text intent. Returns an honest structured result.

    Resolution uses the Vance provider abstraction with `local_eligible=True`;
    if it resolves to Ollama AND the local completion succeeds, the real local
    output + provider/model/cost is returned. Otherwise an honest fallback marker
    (no fabricated text) pointing at OpenClaw."""
    if not is_eligible(intent):
        return {"ok": False, "reason": "intent_not_eligible",
                "detail": f"'{intent}' is not a local-eligible text intent",
                "eligible_intents": list(ELIGIBLE_INTENTS)}
    prompt = (prompt or "").strip()
    if not prompt:
        return {"ok": False, "reason": "empty_prompt"}

    # Privacy gate (flag-gated; off → byte-identical). Classify BEFORE resolution.
    # private/highly_sensitive with no capable local model must REFUSE rather than
    # emit the OpenClaw fallback marker — never silent cloud fallback.
    privacy_required = False
    try:
        from app.config import privacy_routing_enabled
        if privacy_routing_enabled():
            from app.services import privacy_router
            routing = privacy_router.plan_privacy_route(prompt, mode=mode or "default")
            if routing.local_required and routing.provider_selected != "ollama":
                # No capable local model for private/highly_sensitive text.
                return {"ok": False, "routed_local": False, "provider": "none",
                        "reason": "privacy_blocked_no_local_provider",
                        "privacy_level": routing.level.value,
                        "secrets_detected": routing.decision.secrets_detected,
                        "detail": ("private/highly_sensitive text cannot run: no "
                                   "capable local model and cloud is forbidden "
                                   "(no fabricated text, no cloud fallback)")}
            privacy_required = routing.local_required
    except Exception:  # noqa: BLE001 — privacy must never crash the quick path
        privacy_required = False

    decision = model_router.route(intent=intent, risk_level="safe", message=prompt)
    resolution = route_to_provider(decision, mode=mode, local_eligible=True,
                                   privacy_required=privacy_required)
    est_cost = decision.est_cost_usd

    if resolution.provider is Provider.OLLAMA:
        from app.services.providers.ollama_provider import OLLAMA_PROVIDER
        res = OLLAMA_PROVIDER.complete({"tier": decision.tier, "prompt": prompt,
                                        "system": system})
        if res.get("ok"):
            text = res.get("text", "")
            _record({"ts": time.time(), "provider": "ollama",
                     "model": res.get("model"), "tier": decision.tier,
                     "est_cost_usd": 0.0,  # local = ~no marginal cost
                     "router_est_cost_usd": est_cost, "ok": True,
                     "chars": len(text), "intent": intent})
            return {"ok": True, "provider": "ollama", "model": res.get("model"),
                    "tier": decision.tier, "text": text, "routed_local": True,
                    "fell_back": False, "est_cost_usd": 0.0,
                    "openclaw_est_cost_usd": est_cost,
                    "tokens": {"prompt": res.get("prompt_eval_count"),
                               "output": res.get("eval_count")}}
        # Local failure → honest fallback marker (no fabricated text).
        _record({"ts": time.time(), "provider": "ollama", "model": res.get("model"),
                 "tier": decision.tier, "ok": False, "reason": res.get("reason"),
                 "fell_back": "openclaw", "intent": intent})
        return _fallback(intent, decision.tier, est_cost,
                         reason=res.get("reason", "ollama_error"))

    # Ollama not resolved (ineligible/unavailable) → OpenClaw is the route.
    _record({"ts": time.time(), "provider": "openclaw", "model": decision.model_name,
             "tier": decision.tier, "ok": None, "reason": "local_unavailable",
             "intent": intent})
    return _fallback(intent, decision.tier, est_cost, reason="local_unavailable")


def _fallback(intent: str, tier: str, est_cost: float, *, reason: str) -> dict[str, Any]:
    """Honest fallback: this endpoint does not run the heavy OpenClaw session
    inline — it reports that the eligible intent would be served by the existing
    OpenClaw chat/task path. NEVER fabricates output."""
    return {"ok": False, "routed_local": False, "provider": "openclaw",
            "fell_back": "openclaw", "reason": reason, "tier": tier,
            "openclaw_est_cost_usd": est_cost,
            "detail": ("local provider unavailable for this route; this text "
                       "intent is handled by the OpenClaw chat/task path")}


def status() -> dict[str, Any]:
    """Diagnostics — eligible intents + recent local-routing ledger (no prompts)."""
    from app.services.providers.ollama_provider import status as _oll_status
    ledger = _ledger_snapshot()
    local_ok = sum(1 for e in ledger if e.get("provider") == "ollama" and e.get("ok"))
    return {
        "eligible_intents": list(ELIGIBLE_INTENTS),
        "ollama": _oll_status(),
        "recent_calls": len(ledger),
        "recent_local_ok": local_ok,
        "ledger": ledger[-10:],  # last 10, names/counts only — no prompt content
    }
