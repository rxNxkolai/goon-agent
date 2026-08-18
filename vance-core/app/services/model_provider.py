"""Vance-native model-provider abstraction (P6.1).

Decision-only. **NO live API calls, NO new secrets, NO fake availability.**

This is the foundation for Vance-owned multi-model routing. Today the only
ENABLED provider is **OpenClaw** (the execution runtime), so every LLM route
still resolves to the OpenClaw-backed path — behavior is unchanged. Future
providers (OpenAI, Anthropic, OpenRouter, local/Ollama) are *declared* here and
reported honestly (configured-by-env presence / disabled), so diagnostics and
the future orchestration layer can grow on a stable interface without routing
any traffic to them yet.

Honesty rules:
  * `configured` = the prerequisite (env key / local daemon hint) is PRESENT —
    a boolean only, NEVER the secret value.
  * `enabled`    = Vance is allowed to ROUTE to it (today: only OpenClaw).
  * `available`  = enabled AND configured.
  * No provider is reported available unless it truly is by these rules.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from enum import Enum
from typing import TYPE_CHECKING, Protocol, runtime_checkable

if TYPE_CHECKING:  # avoid an import cycle — RouteDecision is duck-typed at runtime
    from app.services.model_router import RouteDecision


class Provider(str, Enum):
    OPENCLAW = "openclaw"
    OPENAI = "openai"
    ANTHROPIC = "anthropic"
    OPENROUTER = "openrouter"
    OLLAMA = "ollama"
    NONE = "none"  # deterministic / no model invoked


class ProviderKind(str, Enum):
    EXECUTION = "execution"    # routed through the OpenClaw gateway/runtime
    DIRECT_API = "direct_api"  # future direct provider API
    LOCAL = "local"            # on-device (Ollama / llama.cpp)
    NONE = "none"


@dataclass(frozen=True)
class ProviderInfo:
    """Honest, secret-free status for one provider."""
    provider: Provider
    kind: ProviderKind
    enabled: bool          # Vance routes to it today (only OpenClaw is True)
    configured: bool       # prerequisite present (boolean only — never the value)
    available: bool        # enabled AND configured
    requires_secret: bool  # would need an API key to actually run
    note: str = ""

    def public(self) -> dict:
        return {"name": self.provider.value, "kind": self.kind.value,
                "enabled": self.enabled, "configured": self.configured,
                "available": self.available, "requires_secret": self.requires_secret,
                "note": self.note}


@runtime_checkable
class ModelProvider(Protocol):
    """Contract a concrete provider adapter will implement in a LATER phase.
    P6.1 ships NO adapters — only this interface + the resolution logic.
    The completion method is intentionally absent until a provider is wired."""
    name: Provider
    kind: ProviderKind

    def info(self) -> ProviderInfo: ...
    def model_for_tier(self, tier: str) -> str | None: ...
    # Future (NOT P6.1): def complete(self, request) -> ProviderResult: ...


@dataclass
class ProviderCandidate:
    """A (provider, model) option considered for a tier, in priority order."""
    provider: Provider
    model: str | None
    priority: int          # lower = preferred
    available: bool
    reason: str

    def public(self) -> dict:
        return {"provider": self.provider.value, "model": self.model,
                "priority": self.priority, "available": self.available,
                "reason": self.reason}


@dataclass
class ProviderResolution:
    """The resolved provider/model for a routing decision, plus the considered
    candidates and the (future) fallback order. Observability-first."""
    provider: Provider
    model: str | None
    kind: ProviderKind
    tier: str
    llm_required: bool
    reason: str
    candidates: list[ProviderCandidate] = field(default_factory=list)
    fallback_chain: list[str] = field(default_factory=list)
    mode: str = "default"
    preference_order: list[str] = field(default_factory=list)
    # Privacy constraint flag (default False → byte-identical resolution). When
    # True, every non-LOCAL provider is forced unavailable and, if no local
    # candidate exists, the resolved provider is Provider.NONE (NO OpenClaw
    # fallthrough) so the caller can refuse honestly.
    privacy_required: bool = False

    def public(self) -> dict:
        return {"provider": self.provider.value, "model": self.model,
                "kind": self.kind.value, "tier": self.tier,
                "llm_required": self.llm_required, "reason": self.reason,
                "candidates": [c.public() for c in self.candidates],
                "fallback_chain": self.fallback_chain, "mode": self.mode,
                "preference_order": self.preference_order,
                "privacy_required": self.privacy_required}


def _configured(provider: Provider) -> bool:
    """Presence-only detection — booleans, never values. A user who later sets
    the relevant env makes `configured` flip True honestly (still not routed)."""
    from app.config import env_presence
    env = env_presence()
    if provider is Provider.OPENCLAW:
        # OpenClaw is the active gateway runtime; live status is reported in the
        # diagnostics `openclaw` block. Here it is the enabled route target.
        return True
    if provider is Provider.OPENAI:
        return bool(env.get("openai"))
    if provider is Provider.ANTHROPIC:
        return bool(env.get("anthropic"))
    if provider is Provider.OPENROUTER:
        return bool(os.environ.get("OPENROUTER_API_KEY"))
    if provider is Provider.OLLAMA:
        # The Ollama ADAPTER's opt-in flag is the prerequisite (no value read).
        # `configured` reflects the flag; routing stays OFF (see provider_catalog).
        try:
            from app.services.providers.ollama_provider import enabled as _oll_enabled
            return _oll_enabled()
        except Exception:  # noqa: BLE001
            return False
    return False


# Declared provider catalog. Today ONLY OpenClaw is enabled (routed). The rest
# are PLANNED — declared so the future routing order is visible, but never
# routed and never reported available.
_PLANNED_ORDER = (Provider.OLLAMA, Provider.OPENROUTER,
                  Provider.ANTHROPIC, Provider.OPENAI)


def provider_catalog() -> list[ProviderInfo]:
    """All declared providers with honest, secret-free availability."""
    out = [
        ProviderInfo(
            Provider.OPENCLAW, ProviderKind.EXECUTION,
            enabled=True, configured=True, available=True, requires_secret=False,
            note=("active execution runtime — concrete model is owned by the "
                  "OpenClaw gateway; live status in diagnostics.openclaw"),
        ),
    ]
    meta = {
        Provider.OLLAMA: (ProviderKind.LOCAL, False,
                          "planned local/eco tier — not routed in P6.1"),
        Provider.OPENROUTER: (ProviderKind.DIRECT_API, True,
                              "planned breadth/cost router — not routed in P6.1"),
        Provider.ANTHROPIC: (ProviderKind.DIRECT_API, True,
                             "planned direct API — not routed in P6.1"),
        Provider.OPENAI: (ProviderKind.DIRECT_API, True,
                          "planned direct API — not routed in P6.1"),
    }
    for prov in _PLANNED_ORDER:
        if prov is Provider.OLLAMA:
            # The Ollama adapter reports its OWN honest availability (flag +
            # reachable + a usable local model). It is the first concrete
            # provider; routing to it is restricted to eligible text routes.
            try:
                from app.services.providers.ollama_provider import OLLAMA_PROVIDER
                out.append(OLLAMA_PROVIDER.info())
                continue
            except Exception:  # noqa: BLE001 — fall through to a disabled entry
                pass
        kind, requires_secret, note = meta[prov]
        configured = _configured(prov)
        out.append(ProviderInfo(
            prov, kind, enabled=False, configured=configured,
            available=False,  # enabled is False → never available yet
            requires_secret=requires_secret, note=note,
        ))
    return out


VALID_MODES = ("simple", "dev", "your_own")


@dataclass(frozen=True)
class ProviderPolicy:
    """Per-mode provider PREFERENCE policy. It only orders the declared
    candidate/fallback chain for FUTURE routing — it does NOT enable any new
    provider. Today OpenClaw is the only enabled provider, so the resolved
    provider is OpenClaw under every policy."""
    mode: str
    preference_order: tuple[Provider, ...]  # declared future preference
    eco_first: bool                         # cheapest/local tier preferred
    pinning_allowed: bool                   # mode may pin a provider/model (future)
    custom_policy_ready: bool               # mode accepts bring-your-own policy (future)
    description: str

    def summary(self) -> str:
        return " → ".join(p.value for p in self.preference_order)

    def public(self) -> dict:
        return {"mode": self.mode,
                "preference_order": [p.value for p in self.preference_order],
                "eco_first": self.eco_first, "pinning_allowed": self.pinning_allowed,
                "custom_policy_ready": self.custom_policy_ready,
                "summary": self.summary(), "description": self.description}


# Declared per-mode preference orders. OpenClaw stays the only ENABLED provider,
# so the RESOLVED provider is OpenClaw in every mode; these orders only shape the
# (future) fallback chain so the eco/cheap-first vs runtime-first intent is visible.
_POLICIES = {
    "simple": ProviderPolicy(
        "simple",
        (Provider.OLLAMA, Provider.OPENROUTER, Provider.OPENCLAW,
         Provider.ANTHROPIC, Provider.OPENAI),
        eco_first=True, pinning_allowed=False, custom_policy_ready=False,
        description=("eco/cheap-first — prefer local Ollama, then cheap OpenRouter, "
                     "then OpenClaw; model choice is automatic and hidden")),
    "dev": ProviderPolicy(
        "dev",
        (Provider.OPENCLAW, Provider.OLLAMA, Provider.OPENROUTER,
         Provider.ANTHROPIC, Provider.OPENAI),
        eco_first=False, pinning_allowed=True, custom_policy_ready=False,
        description=("runtime-first, pinning-ready — OpenClaw default; a developer "
                     "may pin a tier→provider/model map (future)")),
    "your_own": ProviderPolicy(
        "your_own",
        (Provider.OPENCLAW, Provider.OLLAMA, Provider.OPENROUTER,
         Provider.ANTHROPIC, Provider.OPENAI),
        eco_first=False, pinning_allowed=True, custom_policy_ready=True,
        description=("custom-policy-ready — defaults to runtime-first; bring-your-own "
                     "providers/endpoints and arbitrary policies (future)")),
}


def normalize_mode(mode: str | None) -> str:
    """Resolve a mode string. 'default'/None/invalid → the configured VanceMode
    (which itself falls back to 'simple'). Never raises."""
    if mode in (None, "", "default"):
        try:
            from app.config import vance_mode
            return vance_mode()
        except Exception:  # noqa: BLE001
            return "simple"
    m = str(mode).strip().lower().replace("-", "_")
    return m if m in VALID_MODES else "simple"


def policy_for_mode(mode: str | None) -> ProviderPolicy:
    return _POLICIES[normalize_mode(mode)]


def route_to_provider(decision: "RouteDecision", *, mode: str = "default",
                      local_eligible: bool = False,
                      privacy_required: bool = False) -> ProviderResolution:
    """Resolve a tier `RouteDecision` to a concrete (provider, model).

    Default (`local_eligible=False`): every LLM route resolves to OpenClaw —
    byte-identical to before. The Ollama local provider is only a candidate for
    routes the caller marks `local_eligible=True` (low-risk TEXT intents); even
    then it is chosen only when the adapter reports itself available (flag on +
    daemon reachable + a usable local model), and OpenClaw remains the fallback.
    The per-mode `ProviderPolicy` orders the candidate/fallback chain.

    `privacy_required=True` (default False keeps today identical): every
    non-LOCAL candidate (OpenClaw + every DIRECT_API provider) is forced
    `available=False` ("cloud forbidden by privacy policy"). If no LOCAL
    candidate is available afterwards, the resolution is `Provider.NONE` with
    reason `privacy_blocked_no_local_provider` — there is NO OpenClaw
    fallthrough, so the caller refuses honestly instead of leaking to cloud."""
    policy = policy_for_mode(mode)
    active_mode = policy.mode
    tier = decision.tier
    if not decision.llm_required:
        return ProviderResolution(
            provider=Provider.NONE, model=None, kind=ProviderKind.NONE,
            tier=tier, llm_required=False,
            reason="deterministic/blocked route — no model invoked",
            candidates=[], fallback_chain=[], mode=active_mode,
            preference_order=[p.value for p in policy.preference_order],
            privacy_required=privacy_required)

    catalog = {p.provider: p for p in provider_catalog()}
    # Under privacy_required, a LOCAL provider may serve the route even if the
    # caller didn't pre-mark it local_eligible (the privacy gate is the eligibility
    # signal). Cloud is forbidden, so Ollama is the only acceptable target.
    local_ok = bool(local_eligible or privacy_required)
    # Build one candidate per provider, ORDERED by the mode's preference order.
    candidates: list[ProviderCandidate] = []
    for prio, prov in enumerate(policy.preference_order):
        info = catalog.get(prov)
        if prov is Provider.OPENCLAW:
            # OpenClaw is cloud (execution runtime). Forbidden under privacy.
            if privacy_required:
                candidates.append(ProviderCandidate(
                    provider=Provider.OPENCLAW, model=None, priority=prio,
                    available=False,
                    reason="cloud forbidden by privacy policy"))
            else:
                candidates.append(ProviderCandidate(
                    provider=Provider.OPENCLAW, model=decision.model_name,
                    priority=prio, available=True,
                    reason="OpenClaw is the active execution runtime / safe fallback"))
        elif prov is Provider.OLLAMA:
            # Available for routing when the route is local-ok (caller-eligible OR
            # privacy-required) AND the adapter is genuinely available (flag +
            # reachable + local model).
            adapter_available = bool(info and info.available)
            oll_available = bool(local_ok and adapter_available)
            model = None
            if oll_available:
                try:
                    from app.services.providers.ollama_provider import model_for_tier_available
                    model = model_for_tier_available(tier)
                except Exception:  # noqa: BLE001
                    model, oll_available = None, False
            reason = ("local/eco route eligible + available" if oll_available else
                      "not eligible (text-only)" if not local_ok else
                      "unavailable (flag off / unreachable / no local model)")
            candidates.append(ProviderCandidate(
                provider=Provider.OLLAMA, model=model, priority=prio,
                available=oll_available, reason=reason))
        else:
            # Planned DIRECT_API providers — never routed today; under privacy
            # they are explicitly cloud-forbidden as well.
            if privacy_required:
                reason = "cloud forbidden by privacy policy"
            else:
                state = "configured" if (info and info.configured) else "unconfigured"
                reason = f"planned ({state}, disabled — not routed yet)"
            candidates.append(ProviderCandidate(
                provider=prov, model=None, priority=prio, available=False,
                reason=reason))

    # Resolve to the FIRST AVAILABLE candidate in preference order. With
    # local_eligible False (the default), only OpenClaw is available → unchanged.
    primary = next((c for c in candidates if c.available), None)

    if primary is None:
        # Only reachable under privacy_required (otherwise OpenClaw is always
        # available). No capable local provider + cloud forbidden → refuse.
        return ProviderResolution(
            provider=Provider.NONE, model=None, kind=ProviderKind.NONE,
            tier=tier, llm_required=True,
            reason="privacy_blocked_no_local_provider",
            candidates=candidates,
            fallback_chain=[c.provider.value for c in candidates],
            mode=active_mode,
            preference_order=[p.value for p in policy.preference_order],
            privacy_required=True)

    fallback = [c.provider.value for c in candidates if c is not primary]
    resolved_reason = (
        f"resolved local-only via '{active_mode}' policy (privacy routing — "
        f"cloud forbidden)" if privacy_required else
        f"resolved via OpenClaw under '{active_mode}' policy "
        f"(Vance-native provider abstraction; multi-provider routing "
        f"deferred to P6.3+)")

    resolved_kind = (ProviderKind.LOCAL if primary.provider is Provider.OLLAMA
                     else ProviderKind.EXECUTION)
    return ProviderResolution(
        provider=primary.provider, model=primary.model,
        kind=resolved_kind,
        tier=tier, llm_required=True,
        reason=resolved_reason,
        candidates=candidates,
        fallback_chain=fallback,
        mode=active_mode,
        preference_order=[p.value for p in policy.preference_order],
        privacy_required=privacy_required)


def status() -> dict:
    """Diagnostics view — providers + a sample resolution. Secret-free."""
    cat = provider_catalog()
    sample = None
    try:
        from app.services.model_router import route  # lazy — avoid import cycle
        d = route(intent="general", risk_level="safe", message="sample")
        if d.provider_resolution is not None:
            r = d.provider_resolution
            sample = {"tier": r.tier, "provider": r.provider.value,
                      "model": r.model, "fallback_chain": r.fallback_chain,
                      "mode": r.mode, "preference_order": r.preference_order}
    except Exception:  # noqa: BLE001 — diagnostics must never crash
        sample = None
    active = normalize_mode("default")
    policy = policy_for_mode(active)
    try:
        from app.services.providers.ollama_provider import status as _oll_status
        ollama_adapter = _oll_status()
    except Exception:  # noqa: BLE001 — diagnostics must never crash
        ollama_adapter = {"adapter": "ollama", "error": "status_unavailable"}
    return {
        "ok": True,
        "abstraction": "vance-native",
        "active_mode": active,
        "policy": policy.public(),
        "enabled_providers": [p.provider.value for p in cat if p.enabled],
        "planned_providers": [p.provider.value for p in cat if not p.enabled],
        "providers": [p.public() for p in cat],
        "adapters": {"ollama": ollama_adapter},
        "default_resolution": sample,
        "multi_provider_routing": "deferred (P6.4+)",
        "secrets_exposed": False,
    }
