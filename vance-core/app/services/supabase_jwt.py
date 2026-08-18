"""Supabase JWT verification — structure-first, secret-tolerant.

Verifies a JWT using one of two paths:
  1. HS256 with `SUPABASE_JWT_SECRET` env (Supabase legacy access tokens).
  2. RS256/ES256 with `SUPABASE_JWKS_URL` env (Supabase ECC / KMS keys).

If neither env is set, every token is rejected with a structured error so
production NEVER silently treats unverified tokens as valid. Dev-token
mode is handled in `app.auth` and is the only legitimate bypass — and only
when `VANCE_DEV_MODE=1`.

The implementation is dependency-light on purpose: HS256 decode uses only
the stdlib (`hmac`, `hashlib`, `base64`, `json`). RS256/ES256 requires
`PyJWT` + a JWKS fetcher; when those aren't available we emit a clear
"jwt_library_missing" error rather than silently failing open.

No secrets are printed by this module. The returned `Principal` carries
sub/email only.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass
from typing import Any


@dataclass
class JwtPrincipal:
    sub: str
    email: str
    issuer: str | None
    expires_at: int | None


class JwtVerificationError(Exception):
    """Raised when a token fails verification. `reason` is a closed code."""

    def __init__(self, reason: str, *, detail: str = "") -> None:
        super().__init__(detail or reason)
        self.reason = reason
        self.detail = detail


# ---- HS256 path (Supabase legacy / project-secret tokens) -------------------

def _b64url_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


def _safe_load_jwt_segments(token: str) -> tuple[dict, dict, bytes, bytes]:
    """Return (header, payload, signing_input, signature) without verifying.
    Raises JwtVerificationError if shape is malformed."""
    parts = token.split(".")
    if len(parts) != 3:
        raise JwtVerificationError("malformed", detail="expected 3 jwt parts")
    try:
        header = json.loads(_b64url_decode(parts[0]))
        payload = json.loads(_b64url_decode(parts[1]))
        sig = _b64url_decode(parts[2])
    except Exception as exc:  # noqa: BLE001 — malformed token
        raise JwtVerificationError("malformed", detail=str(exc)[:80]) from None
    signing_input = (parts[0] + "." + parts[1]).encode("ascii")
    return header, payload, signing_input, sig


def verify_hs256(token: str, *, secret: str,
                 issuer: str | None = None,
                 audience: str | None = None,
                 now: int | None = None) -> JwtPrincipal:
    header, payload, signing_input, sig = _safe_load_jwt_segments(token)
    if header.get("alg") != "HS256":
        raise JwtVerificationError("alg_mismatch",
                                   detail=f"got {header.get('alg')}, want HS256")
    expected = hmac.new(secret.encode("utf-8"), signing_input,
                        hashlib.sha256).digest()
    if not hmac.compare_digest(expected, sig):
        raise JwtVerificationError("bad_signature")
    _check_claims(payload, issuer=issuer, audience=audience, now=now)
    sub = payload.get("sub") or ""
    email = payload.get("email") or ""
    if not sub:
        raise JwtVerificationError("missing_sub")
    return JwtPrincipal(sub=str(sub), email=str(email),
                        issuer=payload.get("iss"),
                        expires_at=int(payload.get("exp")) if payload.get("exp") else None)


# ---- RS256/ES256 path (JWKS-backed Supabase tokens) -------------------------

def verify_via_jwks(token: str, *, jwks_url: str,
                    issuer: str | None = None,
                    audience: str | None = None,
                    now: int | None = None) -> JwtPrincipal:
    """RS256/ES256 path. Requires PyJWT + a JWKS fetch. If the library is
    not installed we surface a clear error code — never silently succeed."""
    try:
        import jwt  # type: ignore[import-not-found]
        from jwt import PyJWKClient  # type: ignore[import-not-found]
    except ImportError as exc:
        raise JwtVerificationError("jwt_library_missing",
                                   detail=str(exc)[:80]) from None
    try:
        jwks = PyJWKClient(jwks_url)
        signing_key = jwks.get_signing_key_from_jwt(token).key
        options = {"verify_aud": bool(audience)}
        decoded: dict[str, Any] = jwt.decode(  # type: ignore[no-untyped-call]
            token, signing_key, algorithms=["RS256", "ES256"],
            audience=audience, issuer=issuer, options=options,
        )
    except Exception as exc:  # noqa: BLE001 — closed error path below
        raise JwtVerificationError("verification_failed",
                                   detail=type(exc).__name__) from None
    sub = decoded.get("sub") or ""
    if not sub:
        raise JwtVerificationError("missing_sub")
    return JwtPrincipal(sub=str(sub),
                        email=str(decoded.get("email") or ""),
                        issuer=decoded.get("iss"),
                        expires_at=int(decoded.get("exp")) if decoded.get("exp") else None)


# ---- Public entry: route based on env --------------------------------------

def verify_supabase_jwt(token: str, *, now: int | None = None) -> JwtPrincipal:
    """Top-level entry. Selects the verification path from env. Raises
    JwtVerificationError on any failure. Never prints secrets."""
    issuer = os.environ.get("SUPABASE_JWT_ISSUER") or None
    audience = os.environ.get("SUPABASE_JWT_AUDIENCE") or None
    secret = os.environ.get("SUPABASE_JWT_SECRET")
    jwks_url = os.environ.get("SUPABASE_JWKS_URL")
    if secret:
        return verify_hs256(token, secret=secret, issuer=issuer,
                            audience=audience, now=now)
    if jwks_url:
        return verify_via_jwks(token, jwks_url=jwks_url, issuer=issuer,
                               audience=audience, now=now)
    raise JwtVerificationError("not_configured",
                               detail="set SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL")


def _check_claims(payload: dict, *, issuer: str | None,
                  audience: str | None, now: int | None) -> None:
    now = now if now is not None else int(time.time())
    exp = payload.get("exp")
    if exp is not None and int(exp) <= now:
        raise JwtVerificationError("expired", detail=f"exp={exp}")
    nbf = payload.get("nbf")
    if nbf is not None and int(nbf) > now:
        raise JwtVerificationError("not_yet_valid", detail=f"nbf={nbf}")
    iss = payload.get("iss")
    if issuer and iss and iss != issuer:
        raise JwtVerificationError("issuer_mismatch", detail=f"got={iss}")
    aud = payload.get("aud")
    if audience and aud and aud != audience and (
        isinstance(aud, list) and audience not in aud
    ):
        raise JwtVerificationError("audience_mismatch", detail=f"got={aud}")


def status() -> dict:
    """Diagnostics-safe status. No secrets — only env presence booleans."""
    return {
        "configured": bool(os.environ.get("SUPABASE_JWT_SECRET")
                           or os.environ.get("SUPABASE_JWKS_URL")),
        "mode": ("hs256" if os.environ.get("SUPABASE_JWT_SECRET")
                 else "jwks" if os.environ.get("SUPABASE_JWKS_URL")
                 else "not_configured"),
        "issuer_set": bool(os.environ.get("SUPABASE_JWT_ISSUER")),
        "audience_set": bool(os.environ.get("SUPABASE_JWT_AUDIENCE")),
    }
