"""Auth principal resolution — VANCE_CORE_API_CONTRACT §1.

Supported this sprint:
  * **dev skip-login** (the safe Sprint-11 test path): in dev mode the
    literal bearer `dev-token` -> principal
    `{user_id:"dev-user-id", email:"dev@example.com"}`.
  * a structured 401 matching the contract body convention.

Full Supabase JWT (JWKS, RS256/ES256, issuer/audience) verification is
intentionally deferred to a later phase and is reported honestly in
diagnostics — it is NOT silently stubbed as "verified". Non-dev bearer
tokens are therefore rejected with `invalid_token` until that phase.
PUBLIC routes (contract §1) never call `require_principal`.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Header, HTTPException

from app.config import is_dev_mode

DEV_TOKEN = "dev-token"  # noqa: S105 — public, documented dev skip-login sentinel


@dataclass
class Principal:
    user_id: str
    email: str
    via: str  # "dev-token" | "jwt"


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def resolve_principal(authorization: str | None) -> Principal | None:
    token = _bearer(authorization)
    if not token:
        return None
    if is_dev_mode() and token == DEV_TOKEN:
        return Principal(user_id="dev-user-id", email="dev@example.com",
                         via="dev-token")
    # Real Supabase JWT verification. If env not configured this raises
    # `not_configured`; if signature/claims invalid it raises a specific
    # reason. We map every error to a None (rejected) — callers see 401 —
    # so production NEVER silently accepts unverified tokens.
    try:
        from app.services.supabase_jwt import verify_supabase_jwt
        jp = verify_supabase_jwt(token)
        email = jp.email or ""
        return Principal(user_id=jp.sub, email=email, via="jwt")
    except Exception:  # noqa: BLE001 — closed; structured 401 upstream
        return None


def _unauthorized(reason: str = "invalid_token") -> HTTPException:
    return HTTPException(
        status_code=401,
        detail={"error": reason, "message": "Authentication required."},
    )


async def require_principal(authorization: str | None = Header(default=None)) -> Principal:
    p = resolve_principal(authorization)
    if p is None:
        raise _unauthorized()
    return p


async def optional_principal(
    authorization: str | None = Header(default=None),
) -> Principal | None:
    return resolve_principal(authorization)
