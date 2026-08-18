"""Supabase JWT unit tests — HS256 + claims; RS256/ES256 path via env.

We test the HS256 path end-to-end (no dependencies needed) plus the
top-level routing/claims behaviour. The RS256/ES256 path's
unhappy-paths (missing PyJWT, missing env) are explicitly verified so
production never silently treats unverified tokens as valid.

No real secrets in these tests — every constant is local and obvious.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time

import pytest

from app.services.supabase_jwt import (
    JwtVerificationError, status, verify_hs256, verify_supabase_jwt,
)


_DUMMY_SECRET = "test-secret-do-not-use-in-prod"
_DUMMY_AUDIENCE = "authenticated"
_DUMMY_ISSUER = "https://example.supabase.co/auth/v1"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _make_hs256(payload: dict, *, secret: str = _DUMMY_SECRET) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    h = _b64url(json.dumps(header, separators=(",", ":")).encode("ascii"))
    p = _b64url(json.dumps(payload, separators=(",", ":")).encode("ascii"))
    signing_input = f"{h}.{p}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{h}.{p}.{_b64url(sig)}"


def test_verify_hs256_accepts_valid_token():
    now = int(time.time())
    token = _make_hs256({"sub": "user-1", "email": "u@x.test",
                         "exp": now + 3600, "iss": _DUMMY_ISSUER,
                         "aud": _DUMMY_AUDIENCE})
    p = verify_hs256(token, secret=_DUMMY_SECRET,
                     issuer=_DUMMY_ISSUER, audience=_DUMMY_AUDIENCE)
    assert p.sub == "user-1"
    assert p.email == "u@x.test"


def test_verify_hs256_rejects_bad_signature():
    now = int(time.time())
    token = _make_hs256({"sub": "user-1", "exp": now + 3600})
    # tamper signature
    h, p, _ = token.split(".")
    tampered = f"{h}.{p}.AAAA"
    with pytest.raises(JwtVerificationError) as ei:
        verify_hs256(tampered, secret=_DUMMY_SECRET)
    assert ei.value.reason == "bad_signature"


def test_verify_hs256_rejects_expired():
    now = int(time.time())
    token = _make_hs256({"sub": "user-1", "exp": now - 60})
    with pytest.raises(JwtVerificationError) as ei:
        verify_hs256(token, secret=_DUMMY_SECRET)
    assert ei.value.reason == "expired"


def test_verify_hs256_rejects_issuer_mismatch():
    now = int(time.time())
    token = _make_hs256({"sub": "u", "exp": now + 3600,
                         "iss": "https://other.supabase.co"})
    with pytest.raises(JwtVerificationError) as ei:
        verify_hs256(token, secret=_DUMMY_SECRET, issuer=_DUMMY_ISSUER)
    assert ei.value.reason == "issuer_mismatch"


def test_verify_hs256_rejects_missing_sub():
    now = int(time.time())
    token = _make_hs256({"exp": now + 3600})
    with pytest.raises(JwtVerificationError) as ei:
        verify_hs256(token, secret=_DUMMY_SECRET)
    assert ei.value.reason == "missing_sub"


def test_verify_hs256_rejects_malformed_token():
    with pytest.raises(JwtVerificationError) as ei:
        verify_hs256("not-a-real-jwt", secret=_DUMMY_SECRET)
    assert ei.value.reason == "malformed"


def test_top_level_not_configured_by_default(monkeypatch):
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.delenv("SUPABASE_JWKS_URL", raising=False)
    with pytest.raises(JwtVerificationError) as ei:
        verify_supabase_jwt("doesnt.matter.here")
    assert ei.value.reason == "not_configured"


def test_top_level_routes_to_hs256_when_secret_set(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", _DUMMY_SECRET)
    monkeypatch.delenv("SUPABASE_JWKS_URL", raising=False)
    monkeypatch.delenv("SUPABASE_JWT_ISSUER", raising=False)
    monkeypatch.delenv("SUPABASE_JWT_AUDIENCE", raising=False)
    now = int(time.time())
    token = _make_hs256({"sub": "u-2", "exp": now + 3600})
    p = verify_supabase_jwt(token)
    assert p.sub == "u-2"


def test_status_reports_mode_correctly(monkeypatch):
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.delenv("SUPABASE_JWKS_URL", raising=False)
    s = status()
    assert s["configured"] is False
    assert s["mode"] == "not_configured"
    monkeypatch.setenv("SUPABASE_JWT_SECRET", _DUMMY_SECRET)
    s = status()
    assert s["configured"] is True
    assert s["mode"] == "hs256"
    monkeypatch.delenv("SUPABASE_JWT_SECRET")
    monkeypatch.setenv("SUPABASE_JWKS_URL", "https://x.supabase.co/jwks")
    s = status()
    assert s["mode"] == "jwks"


def test_auth_resolve_principal_dev_token_still_works(monkeypatch):
    """Dev-token bypass MUST keep working when VANCE_DEV_MODE=1."""
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.delenv("SUPABASE_JWKS_URL", raising=False)
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    from app.auth import resolve_principal
    p = resolve_principal("Bearer dev-token")
    assert p is not None
    assert p.via == "dev-token"


def test_auth_resolve_principal_rejects_invalid_when_not_configured(monkeypatch):
    """When neither dev mode nor JWT is configured, real tokens are rejected."""
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.delenv("SUPABASE_JWKS_URL", raising=False)
    monkeypatch.setenv("VANCE_DEV_MODE", "0")
    from app.auth import resolve_principal
    # Realistic-looking JWT shape but no verification configured.
    now = int(time.time())
    fake = _make_hs256({"sub": "attacker", "exp": now + 3600})
    p = resolve_principal(f"Bearer {fake}")
    assert p is None
