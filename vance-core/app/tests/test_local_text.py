"""Live Ollama routing for low-risk text (Slice A) — gated, OpenClaw fallback.

No real daemon: reachability + tags + completion are monkeypatched so the path
is provable offline. Proves: flag off → byte-identical (OpenClaw); flag on +
reachable + model → Ollama resolves for eligible text and runs; failure falls
back honestly; ineligible/tool routes never touch Ollama.
"""

from __future__ import annotations

import pytest

from app.services import local_text, model_provider, model_router
from app.services.model_provider import Provider
from app.services.providers import ollama_provider

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture(autouse=True)
def _clean():
    ollama_provider._reset_probe_cache()
    yield
    ollama_provider._reset_probe_cache()


def _make_live(monkeypatch, models=("llama3.2:latest",)):
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    monkeypatch.setattr(ollama_provider, "reachable", lambda *a, **k: True)
    monkeypatch.setattr(ollama_provider, "usable_models", lambda *a, **k: list(models))


# ── capability gate ──────────────────────────────────────────────────────────

def test_usable_models_empty_when_disabled(monkeypatch):
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    assert ollama_provider.usable_models() == []


def test_supports_matches_bare_name(monkeypatch):
    _make_live(monkeypatch, models=("llama3.2:latest", "qwen3:4b"))
    assert ollama_provider.supports("llama3.2") is True       # bare → tagged
    assert ollama_provider.supports("qwen3:4b") is True
    assert ollama_provider.supports("mistral") is False


def test_model_for_tier_available_prefers_then_falls_back(monkeypatch):
    _make_live(monkeypatch, models=("llama3.2:latest",))
    assert ollama_provider.model_for_tier_available("T1") == "llama3.2:latest"
    _make_live(monkeypatch, models=("qwen3:4b",))
    assert ollama_provider.model_for_tier_available("T1") == "qwen3:4b"  # first local


# ── routing resolution ───────────────────────────────────────────────────────

def test_default_route_is_byte_identical_to_openclaw(monkeypatch):
    # Even with the adapter live, a NON-local-eligible route stays OpenClaw.
    _make_live(monkeypatch)
    d = model_router.route(intent="general", risk_level="safe", message="x")
    r = model_provider.route_to_provider(d)  # local_eligible defaults False
    assert r.provider is Provider.OPENCLAW
    assert r.model == d.model_name == "vance-t1-neutral"


def test_local_eligible_resolves_ollama_when_available(monkeypatch):
    _make_live(monkeypatch, models=("llama3.2:latest",))
    d = model_router.route(intent="summarize", risk_level="safe", message="hi")
    r = model_provider.route_to_provider(d, mode="simple", local_eligible=True)
    assert r.provider is Provider.OLLAMA
    assert r.model == "llama3.2:latest"


def test_local_eligible_but_unavailable_stays_openclaw(monkeypatch):
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    monkeypatch.setattr(ollama_provider, "reachable", lambda *a, **k: False)
    d = model_router.route(intent="summarize", risk_level="safe", message="hi")
    r = model_provider.route_to_provider(d, mode="simple", local_eligible=True)
    assert r.provider is Provider.OPENCLAW


# ── thin execution path ──────────────────────────────────────────────────────

def test_quick_text_runs_local_when_live(monkeypatch):
    _make_live(monkeypatch, models=("llama3.2:latest",))
    monkeypatch.setattr(ollama_provider.OLLAMA_PROVIDER, "complete",
                        lambda req: {"ok": True, "provider": "ollama",
                                     "model": "llama3.2:latest", "text": "a summary",
                                     "prompt_eval_count": 12, "eval_count": 5})
    out = local_text.run_quick_text("summarize", "long text here")
    assert out["ok"] is True and out["provider"] == "ollama"
    assert out["routed_local"] is True and out["text"] == "a summary"
    assert out["est_cost_usd"] == 0.0  # local = ~no marginal cost


def test_quick_text_falls_back_honestly_on_local_error(monkeypatch):
    _make_live(monkeypatch, models=("llama3.2:latest",))
    monkeypatch.setattr(ollama_provider.OLLAMA_PROVIDER, "complete",
                        lambda req: {"ok": False, "reason": "ollama_error",
                                     "provider": "ollama"})
    out = local_text.run_quick_text("summarize", "x")
    assert out["ok"] is False and out["routed_local"] is False
    assert out["fell_back"] == "openclaw"
    assert "text" not in out  # never fabricates fallback text


def test_quick_text_flag_off_falls_back(monkeypatch):
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    out = local_text.run_quick_text("summarize", "x")
    assert out["ok"] is False and out["routed_local"] is False
    assert out["provider"] == "openclaw"


def test_ineligible_intent_rejected():
    out = local_text.run_quick_text("buy_stuff", "x")
    assert out["ok"] is False and out["reason"] == "intent_not_eligible"


# ── endpoint + diagnostics ───────────────────────────────────────────────────

def test_quick_endpoint_and_status(client):
    r = client.post("/api/v3/llm/quick",
                    json={"intent": "summarize", "prompt": "hello"}, headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert "routed_local" in body  # flag off in tests → honest fallback
    st = client.get("/api/v3/llm/status", headers=DEV).json()
    assert st["eligible_intents"] == ["summarize", "plan_text", "extract"]


def test_quick_endpoint_requires_auth(client):
    assert client.post("/api/v3/llm/quick", json={"intent": "summarize"}).status_code in (401, 403)


def test_diagnostics_include_local_routing(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "local_routing" in rt
    assert rt["local_routing"]["ollama"]["adapter"] == "ollama"
