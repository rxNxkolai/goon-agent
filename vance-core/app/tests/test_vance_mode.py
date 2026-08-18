"""VanceMode + ProviderPolicy (P6.2) — per-mode policy, no behavior change.

The mode reorders the DECLARED provider preference/fallback chain only. OpenClaw
stays the resolved provider in every mode; no new provider is enabled; no secret
is read or emitted.
"""

from __future__ import annotations

import pytest

from app import config
from app.services import model_provider, model_router
from app.services.model_provider import Provider

DEV = {"Authorization": "Bearer dev-token"}


def test_default_mode_is_simple(monkeypatch):
    monkeypatch.delenv("VANCE_MODE", raising=False)
    assert config.vance_mode() == "simple"
    assert config.vance_mode_valid() is True


def test_env_mode_parsing(monkeypatch):
    for raw, expected in [("dev", "dev"), ("your_own", "your_own"),
                          ("your-own", "your_own"), ("SIMPLE", "simple"),
                          ("  Dev ", "dev")]:
        monkeypatch.setenv("VANCE_MODE", raw)
        assert config.vance_mode() == expected
        assert config.vance_mode_valid() is True


def test_invalid_mode_falls_back_safely_and_honestly(monkeypatch):
    monkeypatch.setenv("VANCE_MODE", "wizard")
    assert config.vance_mode() == "simple"          # safe fallback
    assert config.vance_mode_valid() is False       # honestly reported as invalid
    assert config.vance_mode_raw() == "wizard"      # raw value preserved


def test_each_mode_preference_order():
    simple = model_provider.policy_for_mode("simple")
    dev = model_provider.policy_for_mode("dev")
    your_own = model_provider.policy_for_mode("your_own")
    assert [p.value for p in simple.preference_order] == \
        ["ollama", "openrouter", "openclaw", "anthropic", "openai"]
    assert simple.eco_first is True and simple.pinning_allowed is False
    assert [p.value for p in dev.preference_order] == \
        ["openclaw", "ollama", "openrouter", "anthropic", "openai"]
    assert dev.pinning_allowed is True and dev.custom_policy_ready is False
    assert your_own.custom_policy_ready is True and your_own.pinning_allowed is True
    # invalid mode → simple policy (safe)
    assert model_provider.policy_for_mode("bogus").mode == "simple"


def test_openclaw_is_resolved_provider_in_every_mode():
    d = model_router.route(intent="general", risk_level="safe", message="x")
    for mode in ("simple", "dev", "your_own"):
        r = model_provider.route_to_provider(d, mode=mode)
        assert r.provider is Provider.OPENCLAW          # resolved provider unchanged
        assert r.model == d.model_name == "vance-t1-neutral"  # model unchanged
        assert r.mode == mode
        # fallback chain reflects the mode's preference order minus the resolved
        assert "openclaw" not in r.fallback_chain
        assert set(r.fallback_chain) == {"ollama", "openrouter", "anthropic", "openai"}
        # only OpenClaw is available; nothing else is routed
        assert [c.provider.value for c in r.candidates if c.available] == ["openclaw"]


def test_simple_mode_is_eco_first_ordering():
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d, mode="simple")
    # eco-first: the declared preference puts local/cheap before the runtime
    assert r.preference_order[:2] == ["ollama", "openrouter"]
    # but resolved is still OpenClaw (only enabled), so fallback starts cheap
    assert r.fallback_chain[:2] == ["ollama", "openrouter"]


def test_behavior_unchanged_resolved_provider_and_tier(monkeypatch):
    # Switching mode must NOT change tier/cost/token/model outcomes.
    monkeypatch.setenv("VANCE_MODE", "dev")
    full = model_router.route(intent="general", risk_level="safe",
                              message="x", context_chars=20_000)
    raw = model_router._route_raw(intent="general", risk_level="safe",
                                  message="x", context_chars=20_000)
    assert (full.tier, full.est_input_tokens, full.est_output_tokens,
            full.est_cost_usd, full.model_name) == (
        raw.tier, raw.est_input_tokens, raw.est_output_tokens,
        raw.est_cost_usd, raw.model_name)
    assert full.provider_resolution.provider is Provider.OPENCLAW
    assert full.provider_resolution.mode == "dev"


def test_status_includes_mode_and_policy_secret_free(monkeypatch):
    monkeypatch.setenv("VANCE_MODE", "dev")
    st = model_provider.status()
    assert st["active_mode"] == "dev"
    assert st["policy"]["mode"] == "dev"
    assert st["policy"]["preference_order"][0] == "openclaw"
    assert st["secrets_exposed"] is False
    import json
    blob = json.dumps(st).lower()
    assert "sk-" not in blob and "bearer " not in blob


def test_diagnostics_include_vance_mode(monkeypatch, client):
    monkeypatch.setenv("VANCE_MODE", "your_own")
    body = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    vm = body["vance_mode"]
    assert vm["active"] == "your_own"
    assert vm["valid"] is True
    assert "preference" not in vm or isinstance(vm.get("policy_summary"), str)
    assert vm["policy_summary"].startswith("openclaw")
    assert body["model_provider"]["active_mode"] == "your_own"
    assert body["model_provider"]["default_resolution"]["provider"] == "openclaw"
