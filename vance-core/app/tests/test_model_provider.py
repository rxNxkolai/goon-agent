"""Vance-native provider abstraction (P6.1) — decision-only, no live calls.

Proves: behavior is unchanged, OpenClaw is the only routed provider, planned
providers are reported honestly (configured-by-env / disabled), diagnostics
expose the resolution, and NO secrets leak.
"""

from __future__ import annotations

from app.services import model_provider, model_router
from app.services.model_provider import Provider, ProviderKind

DEV = {"Authorization": "Bearer dev-token"}


def test_t0_route_invokes_no_provider():
    d = model_router.route(intent="draft_email", risk_level="safe")
    assert d.tier == "T0"
    r = d.provider_resolution
    assert r is not None
    assert r.provider is Provider.NONE
    assert r.model is None
    assert r.llm_required is False


def test_blocked_route_invokes_no_provider():
    d = model_router.route(intent="general", risk_level="blocked")
    assert d.tier == "T0"
    assert d.provider_resolution.provider is Provider.NONE


def test_general_route_resolves_to_openclaw_default():
    d = model_router.route(intent="general", risk_level="safe", message="do a thing")
    r = d.provider_resolution
    assert r is not None
    # default path is preserved: OpenClaw is the only enabled provider
    assert r.provider is Provider.OPENCLAW
    assert r.kind is ProviderKind.EXECUTION
    # the resolved model is exactly today's router output (behavior unchanged)
    assert r.model == d.model_name == "vance-t1-neutral"
    # planned providers are visible as the future fallback order, none routed
    assert r.fallback_chain == ["ollama", "openrouter", "anthropic", "openai"]


def test_behavior_unchanged_vs_raw():
    # The attached resolution must NOT change tier/cost/token outcomes.
    raw = model_router._route_raw(intent="general", risk_level="safe",
                                  message="x", context_chars=20_000)
    full = model_router.route(intent="general", risk_level="safe",
                              message="x", context_chars=20_000)
    assert (full.tier, full.est_input_tokens, full.est_output_tokens,
            full.est_cost_usd, full.model_name) == (
        raw.tier, raw.est_input_tokens, raw.est_output_tokens,
        raw.est_cost_usd, raw.model_name)
    assert full.tier == "T2"  # large context still escalates exactly as before


def test_catalog_reports_providers_honestly():
    cat = {p.provider: p for p in model_provider.provider_catalog()}
    # OpenClaw: the only enabled + available provider today
    oc = cat[Provider.OPENCLAW]
    assert oc.enabled is True and oc.available is True and oc.requires_secret is False
    # planned providers: never enabled, never available yet
    for prov in (Provider.OPENAI, Provider.ANTHROPIC, Provider.OPENROUTER, Provider.OLLAMA):
        info = cat[prov]
        assert info.enabled is False
        assert info.available is False  # enabled False → never available
    # OpenAI/Anthropic `configured` tracks real env presence (boolean only)
    from app.config import env_presence
    env = env_presence()
    assert cat[Provider.OPENAI].configured == bool(env["openai"])
    assert cat[Provider.ANTHROPIC].configured == bool(env["anthropic"])


def test_status_is_secret_free_and_well_formed():
    st = model_provider.status()
    assert st["ok"] is True
    assert st["abstraction"] == "vance-native"
    assert st["enabled_providers"] == ["openclaw"]
    assert set(st["planned_providers"]) == {"ollama", "openrouter", "anthropic", "openai"}
    assert st["secrets_exposed"] is False
    # availability/config fields are strictly booleans (never a secret value)
    for p in st["providers"]:
        for k in ("enabled", "configured", "available", "requires_secret"):
            assert isinstance(p[k], bool)
    # no value in the serialized status looks like an API key
    import json
    blob = json.dumps(st).lower()
    assert "sk-" not in blob and "bearer " not in blob


def test_diagnostics_includes_provider_resolution(client):
    body = client.get("/api/v3/diagnostics", headers=DEV).json()
    mp = body["runtime"]["model_provider"]
    assert mp["enabled_providers"] == ["openclaw"]
    assert mp["default_resolution"]["provider"] == "openclaw"
    assert mp["default_resolution"]["tier"] in {"T1", "T2"}
    assert mp["secrets_exposed"] is False
