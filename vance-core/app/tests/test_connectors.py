"""Connector framework tests — /connect/*.

Covers the honesty-critical paths WITHOUT any real Google network call:
  * not-configured status + the exact 400 start detail string
  * connected status after a stored token (cred store, no network)
  * catalog list shape (google + slack + notion; note present)
  * disconnect clears the token

The router is mounted on a local FastAPI app so the test does not depend on
main.py wiring (the integrator applies that snippet separately). The credential
store + connectors store dir are pointed at a temp dir so the real
app/storage/connectors/ is never touched, and OAuth env is cleared per case so
"not configured" is the default.
"""

from __future__ import annotations

import importlib
import os
import tempfile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

DEV = {"Authorization": "Bearer dev-token"}
_OAUTH_ENV = ("GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET",
              "GOOGLE_OAUTH_REDIRECT_URI", "GOOGLE_CLIENT_ID",
              "GOOGLE_CLIENT_SECRET")


@pytest.fixture()
def client(monkeypatch):
    """Local app with the connectors router, isolated store, cleared OAuth env."""
    os.environ.setdefault("VANCE_DEV_MODE", "1")
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-connectors-{os.getpid()}-{id(object())}")
    monkeypatch.setenv("VANCE_CONNECTORS_STORE_DIR", tmp)
    for var in _OAUTH_ENV:
        monkeypatch.delenv(var, raising=False)

    # Fresh modules bound to the temp store + cleared env.
    from app.services.connectors import base as base_mod
    importlib.reload(base_mod)
    from app.services.connectors import google as google_mod
    importlib.reload(google_mod)
    from app.services import connectors as conn_pkg
    importlib.reload(conn_pkg)
    from app.routes import connectors as routes_mod
    importlib.reload(routes_mod)

    app = FastAPI()
    app.include_router(routes_mod.router)
    yield TestClient(app)


def test_google_status_not_configured(client):
    res = client.get("/connect/google/status", headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["connected"] is False
    assert body["configured"] is False
    assert body["reason"] == "not_configured"


def test_google_start_not_configured_exact_detail(client):
    res = client.get("/connect/google/start", headers=DEV)
    assert res.status_code == 400
    # Exact string the desktop maps to friendly copy — must not drift.
    assert res.json()["detail"] == "Google OAuth is not configured"


def test_google_status_requires_auth(client):
    res = client.get("/connect/google/status")
    assert res.status_code == 401


def test_catalog_list_shape(client):
    res = client.get("/connect", headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert "note" in body and "fast-path" in body["note"]
    providers = {c["provider"] for c in body["connectors"]}
    assert {"google", "slack", "notion"} <= providers
    for c in body["connectors"]:
        assert set(c.keys()) == {"provider", "connected", "configured", "reason"}
    slack = next(c for c in body["connectors"] if c["provider"] == "slack")
    assert slack["configured"] is False
    assert slack["reason"] == "available_soon"


def test_provider_status_unknown(client):
    res = client.get("/connect/doesnotexist/status", headers=DEV)
    assert res.status_code == 200
    assert res.json()["reason"] == "unknown_provider"


def test_connected_status_then_disconnect(client, monkeypatch):
    """With OAuth configured + a stored token, status reports connected; then
    disconnect clears it. No network: we put the token directly in the store."""
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_ID", "id123")
    monkeypatch.setenv("GOOGLE_OAUTH_CLIENT_SECRET", "secret123")
    monkeypatch.setenv("GOOGLE_OAUTH_REDIRECT_URI", "http://localhost/connect/google/callback")

    from app.services.connectors import base as base_mod
    from app.services.connectors.base import StoredToken

    base_mod.CRED_STORE.put(StoredToken(
        provider="google", user_id="dev-user-id",
        access_token="tok-abc", scope="gmail.readonly",
        account_email="user@example.com", expires_at=0.0,
    ))

    res = client.get("/connect/google/status", headers=DEV)
    body = res.json()
    assert body["configured"] is True
    assert body["connected"] is True
    assert body["account_email"] == "user@example.com"
    assert body["reason"] is None
    # The raw token must never appear in the response body.
    assert "tok-abc" not in res.text

    dres = client.post("/connect/google/disconnect", headers=DEV)
    assert dres.status_code == 200
    assert dres.json()["ok"] is True

    after = client.get("/connect/google/status", headers=DEV)
    assert after.json()["connected"] is False
    assert after.json()["reason"] == "not_connected"


def test_credential_store_obfuscates_at_rest(client, monkeypatch):
    """The on-disk token must not be plainly readable (light base64)."""
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-connectors-rest-{os.getpid()}-{id(object())}")
    monkeypatch.setenv("VANCE_CONNECTORS_STORE_DIR", tmp)
    from app.services.connectors import base as base_mod
    importlib.reload(base_mod)
    from app.services.connectors.base import StoredToken

    base_mod.CRED_STORE.put(StoredToken(
        provider="google", user_id="u1", access_token="PLAINTEXT-TOKEN"))
    path = os.path.join(tmp, "google.json")
    assert os.path.exists(path)
    with open(path, encoding="utf-8") as fh:
        raw = fh.read()
    assert "PLAINTEXT-TOKEN" not in raw
    # Round-trips back to the real value via the store.
    tok = base_mod.CRED_STORE.get("google", "u1")
    assert tok is not None and tok.access_token == "PLAINTEXT-TOKEN"
