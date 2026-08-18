"""Ollama adapter scaffold (P6.3) — disabled by default, no behavior change.

Proves: flag off → no network, Ollama non-routed, OpenClaw resolved; flag on but
unreachable → honest unavailable, OpenClaw still resolved; complete() never
fabricates; diagnostics are secret-free.
"""

from __future__ import annotations

import pytest

from app.services import model_provider, model_router
from app.services.model_provider import Provider
from app.services.providers import ollama_provider

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture(autouse=True)
def _clear_probe():
    ollama_provider._reset_probe_cache()
    yield
    ollama_provider._reset_probe_cache()


def test_flag_off_is_default_and_makes_no_network(monkeypatch):
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    assert ollama_provider.enabled() is False
    # reachable() must NOT probe when disabled — guard urlopen to prove it.
    def _boom(*a, **k):  # noqa: ANN001
        raise AssertionError("network call made while adapter disabled")
    monkeypatch.setattr(ollama_provider.urllib.request, "urlopen", _boom)
    assert ollama_provider.reachable() is False
    info = ollama_provider.OLLAMA_PROVIDER.info()
    assert info.enabled is False and info.available is False and info.configured is False


def test_complete_is_disabled_without_flag(monkeypatch):
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    res = ollama_provider.OLLAMA_PROVIDER.complete({"prompt": "hi"})
    assert res["ok"] is False and res["reason"] == "ollama_disabled"


def test_flag_on_but_unreachable_is_honest(monkeypatch):
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    # simulate an unreachable daemon (urlopen raises)
    def _fail(*a, **k):  # noqa: ANN001
        raise OSError("connection refused")
    monkeypatch.setattr(ollama_provider.urllib.request, "urlopen", _fail)
    assert ollama_provider.enabled() is True
    assert ollama_provider.reachable() is False
    info = ollama_provider.OLLAMA_PROVIDER.info()
    # opted-in (flag) → enabled/configured True, but UNREACHABLE → not available
    assert info.configured is True and info.enabled is True
    assert info.available is False
    res = ollama_provider.OLLAMA_PROVIDER.complete({"prompt": "hi"})
    assert res["ok"] is False and res["reason"] == "ollama_unreachable"


def test_resolution_is_openclaw_regardless_of_flag(monkeypatch):
    d = model_router.route(intent="general", risk_level="safe", message="x")
    # flag off
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)
    r_off = model_provider.route_to_provider(d, mode="simple")
    # flag on (even if a daemon were reachable, routing is not wired this slice)
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    r_on = model_provider.route_to_provider(d, mode="simple")
    for r in (r_off, r_on):
        assert r.provider is Provider.OPENCLAW
        assert r.model == d.model_name == "vance-t1-neutral"
        # only OpenClaw is available → resolved; Ollama never routed here
        assert [c.provider.value for c in r.candidates if c.available] == ["openclaw"]


def test_model_for_tier_mapping():
    p = ollama_provider.OLLAMA_PROVIDER
    assert p.model_for_tier("T0") is None
    assert p.model_for_tier("T1") == "llama3.2"
    assert p.model_for_tier("T2") == "llama3.1:8b"


def test_status_is_secret_free(monkeypatch):
    monkeypatch.setenv("VANCE_PROVIDER_OLLAMA_ENABLED", "1")
    monkeypatch.setenv("OLLAMA_HOST", "http://secret-internal-host:11434")
    st = ollama_provider.status()
    assert st["enabled_flag"] is True
    assert st["host_configured"] is True   # boolean only
    assert st["fallback"] == "openclaw"
    import json
    blob = json.dumps(st)
    assert "secret-internal-host" not in blob  # the host URL is never emitted


def test_diagnostics_include_ollama_adapter(client):
    body = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    oll = body["model_provider"]["adapters"]["ollama"]
    assert oll["adapter"] == "ollama"
    assert oll["available"] is False        # flag off by default → not available
    assert "reachable" in oll and "enabled_flag" in oll
    assert body["model_provider"]["default_resolution"]["provider"] == "openclaw"
