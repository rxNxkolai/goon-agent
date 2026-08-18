"""Settings + BYOK model-key tests — /api/v3/settings.

Honesty + security critical paths WITHOUT any real network call:
  * set / get / delete return MASKED status only (the full key never appears
    in any response body)
  * the .env write is isolated to a temp file (VANCE_ENV_FILE) — the real .env
    is never touched
  * provider validation (bad provider, missing key, openai_compatible needs
    base_url)
  * atomic .env write preserves other lines/keys, rewriting only the target var
  * the test endpoint is mocked (the urllib probe is monkeypatched) — no network

The router is mounted on a local FastAPI app so the test does not depend on
main.py wiring (the integrator applies that snippet separately). The settings
JSON store is pointed at a temp dir so app/storage/settings.json is never
touched, and SUPERVISOR.restart is stubbed so no gateway is spawned.
"""

from __future__ import annotations

import importlib
import json
import os
import tempfile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

DEV = {"Authorization": "Bearer dev-token"}

_FAKE_OPENAI = "sk-test-1234567890ABCDEFveryverysecret"
_FAKE_ANTHROPIC = "sk-ant-test-0987654321ZYXWsecretkey"


@pytest.fixture()
def ctx(monkeypatch, tmp_path):
    """Local app + isolated .env + isolated settings.json + stubbed restart."""
    os.environ.setdefault("VANCE_DEV_MODE", "1")

    env_file = tmp_path / "isolated.env"
    # Seed the .env with unrelated lines that MUST be preserved verbatim.
    env_file.write_text(
        "# header comment\n"
        "VANCE_PROVIDER_OLLAMA_ENABLED=1\n"
        "\n"
        "SOME_OTHER_KEY=keepme\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("VANCE_ENV_FILE", str(env_file))
    # Clear any inherited keys so "not configured" is the default.
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_BASE_URL", raising=False)

    # Fresh service bound to a temp settings store.
    from app.services import user_settings as us_mod
    importlib.reload(us_mod)
    settings_path = str(tmp_path / "settings.json")
    monkeypatch.setattr(us_mod, "_store_path", lambda: settings_path)
    # Re-point the module singleton used by the freshly reloaded routes.
    us_mod.SETTINGS = us_mod.UserSettings()

    from app.routes import settings as routes_mod
    importlib.reload(routes_mod)

    app = FastAPI()
    app.include_router(routes_mod.router)
    client = TestClient(app)
    return {"client": client, "env_file": env_file, "us": us_mod,
            "settings_path": settings_path}


# --- auth -----------------------------------------------------------------

def test_requires_auth(ctx):
    res = ctx["client"].get("/api/v3/settings")
    assert res.status_code == 401


# --- not configured default ----------------------------------------------

def test_get_not_configured(ctx):
    res = ctx["client"].get("/api/v3/settings", headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["model_key"]["configured"] is False
    assert body["model_key"]["last4"] == ""
    assert body["model_key"]["source"] == "not_configured"


# --- set returns masked only ---------------------------------------------

def test_set_openai_key_masked_only(ctx, monkeypatch):
    # Stub the gateway restart so no process is spawned.
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )

    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai", "api_key": _FAKE_OPENAI, "model": "gpt-4o-mini",
    })
    assert res.status_code == 200
    # The full secret must NEVER appear in the response.
    assert _FAKE_OPENAI not in res.text
    body = res.json()
    assert body["ok"] is True
    assert body["applied"] is True
    mk = body["model_key"]
    assert mk["configured"] is True
    assert mk["provider"] == "openai"
    assert mk["last4"] == _FAKE_OPENAI[-4:]
    assert mk["model"] == "gpt-4o-mini"
    # And os.environ now holds the key in-process.
    assert os.environ.get("OPENAI_API_KEY") == _FAKE_OPENAI


def test_env_write_isolated_and_preserves_other_lines(ctx, monkeypatch):
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )

    ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai", "api_key": _FAKE_OPENAI,
    })
    text = ctx["env_file"].read_text(encoding="utf-8")
    # Target var written.
    assert f"OPENAI_API_KEY={_FAKE_OPENAI}" in text
    # Other lines preserved verbatim.
    assert "# header comment" in text
    assert "VANCE_PROVIDER_OLLAMA_ENABLED=1" in text
    assert "SOME_OTHER_KEY=keepme" in text


def test_openai_compatible_writes_base_url(ctx, monkeypatch):
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )

    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai_compatible", "api_key": _FAKE_OPENAI,
        "base_url": "https://openrouter.ai/api/v1",
    })
    assert res.status_code == 200
    assert res.json()["model_key"]["base_url"] == "https://openrouter.ai/api/v1"
    text = ctx["env_file"].read_text(encoding="utf-8")
    assert "OPENAI_BASE_URL=https://openrouter.ai/api/v1" in text


def test_openai_compatible_requires_base_url(ctx):
    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai_compatible", "api_key": _FAKE_OPENAI,
    })
    assert res.status_code == 400
    assert "base_url" in res.json()["detail"]


def test_bad_provider_rejected(ctx):
    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "not_a_provider", "api_key": _FAKE_OPENAI,
    })
    # pydantic Literal rejects -> 422
    assert res.status_code == 422


def test_anthropic_key_masked(ctx, monkeypatch):
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )
    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "anthropic", "api_key": _FAKE_ANTHROPIC,
    })
    assert res.status_code == 200
    assert _FAKE_ANTHROPIC not in res.text
    assert res.json()["model_key"]["last4"] == _FAKE_ANTHROPIC[-4:]
    assert os.environ.get("ANTHROPIC_API_KEY") == _FAKE_ANTHROPIC


# --- restart failure -> applied false ------------------------------------

def test_restart_failure_saves_but_not_applied(ctx, monkeypatch):
    async def _boom():
        raise RuntimeError("gateway down")
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _boom,
        raising=False,
    )
    res = ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai", "api_key": _FAKE_OPENAI,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["applied"] is False
    assert "restart OpenClaw" in body["note"]
    # Key still persisted despite restart failing.
    assert body["model_key"]["configured"] is True


# --- delete clears ---------------------------------------------------------

def test_delete_clears_key(ctx, monkeypatch):
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )
    ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai", "api_key": _FAKE_OPENAI,
    })
    res = ctx["client"].delete("/api/v3/settings/model-key", headers=DEV)
    assert res.status_code == 200
    assert res.json()["configured"] is False
    assert os.environ.get("OPENAI_API_KEY") in (None, "")
    # .env target var blanked, other lines preserved.
    text = ctx["env_file"].read_text(encoding="utf-8")
    assert "SOME_OTHER_KEY=keepme" in text
    assert f"OPENAI_API_KEY={_FAKE_OPENAI}" not in text


# --- non-secret prefs ------------------------------------------------------

def test_update_prefs_roundtrip(ctx):
    res = ctx["client"].put("/api/v3/settings", headers=DEV, json={
        "autonomy_level": "scoped_autonomy", "model": "gpt-4o",
    })
    assert res.status_code == 200
    body = res.json()
    assert body["autonomy_level"] == "scoped_autonomy"
    assert body["model"] == "gpt-4o"
    # Persisted to the isolated JSON store, never the .env.
    with open(ctx["settings_path"], encoding="utf-8") as fh:
        stored = json.load(fh)
    assert stored["autonomy_level"] == "scoped_autonomy"


def test_prefs_store_never_holds_secret(ctx, monkeypatch):
    async def _ok_restart():
        return None
    monkeypatch.setattr(
        "app.services.openclaw_supervisor.SUPERVISOR.restart", _ok_restart,
        raising=False,
    )
    ctx["client"].post("/api/v3/settings/model-key", headers=DEV, json={
        "provider": "openai", "api_key": _FAKE_OPENAI, "model": "gpt-4o-mini",
    })
    with open(ctx["settings_path"], encoding="utf-8") as fh:
        raw = fh.read()
    assert _FAKE_OPENAI not in raw


# --- test endpoint (probe mocked, no network) ------------------------------

def test_test_endpoint_ok(ctx, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", _FAKE_OPENAI)

    def _fake_probe(url, headers, provider):
        # Assert the probe never receives a body that would leak elsewhere and
        # carries the bearer for openai.
        assert "models" in url
        return {"ok": True, "reason": "ok", "provider": provider}
    monkeypatch.setattr(ctx["us"].UserSettings, "_probe",
                        staticmethod(_fake_probe))
    # Re-point routes' SETTINGS to a fresh instance using the patched class.
    from app.routes import settings as routes_mod
    routes_mod.SETTINGS = ctx["us"].UserSettings()

    res = ctx["client"].post("/api/v3/settings/model-key/test", headers=DEV,
                             json={"provider": "openai"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["reason"] == "ok"
    assert body["provider"] == "openai"


def test_test_endpoint_needs_key(ctx, monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    res = ctx["client"].post("/api/v3/settings/model-key/test", headers=DEV,
                             json={"provider": "openai"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "needs_key"


def test_test_endpoint_invalid_key_mapped(ctx, monkeypatch):
    def _fake_probe(url, headers, provider):
        return {"ok": False, "reason": "invalid_key", "provider": provider}
    monkeypatch.setattr(ctx["us"].UserSettings, "_probe",
                        staticmethod(_fake_probe))
    from app.routes import settings as routes_mod
    routes_mod.SETTINGS = ctx["us"].UserSettings()

    res = ctx["client"].post("/api/v3/settings/model-key/test", headers=DEV,
                             json={"provider": "openai", "api_key": _FAKE_OPENAI})
    assert res.status_code == 200
    assert res.json()["reason"] == "invalid_key"
