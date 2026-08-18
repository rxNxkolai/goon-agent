"""API-server bearer auth — the OWN auth for the OpenAI-compatible /v1 surface.

This is intentionally SEPARATE from `app.auth.require_principal` (Supabase JWT /
dev-token). The /v1 endpoints are reached by an external Custom-LLM consumer
(ElevenLabs) that authenticates with a single shared server key
(`VANCE_API_SERVER_KEY`) — NOT a user JWT.

Honest, default-OFF, secret-safe by construction:
  * API server flag OFF (default) → 404 (endpoint not available). The /v1
    surface simply does not exist; zero behavior change, no public exposure.
  * Flag ON but key UNSET → 503 honest "api server key not configured" (we never
    accept an empty/None key as valid).
  * Flag ON + key set → require `Authorization: Bearer <key>` with an EXACT,
    constant-time match (`hmac.compare_digest`). Missing/wrong → 401.

The key is NEVER logged, NEVER echoed in an error body, NEVER placed in
diagnostics — only its presence (a boolean) is ever surfaced elsewhere.
"""

from __future__ import annotations

import hmac

from fastapi import Header, HTTPException

from app.config import api_server_enabled, api_server_key


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


async def require_api_server_key(
    authorization: str | None = Header(default=None),
) -> bool:
    """FastAPI dependency guarding the /v1/chat/completions surface.

    Raises 404 when the API server is disabled, 503 when enabled-but-unkeyed,
    401 on a missing/wrong bearer. Returns True on success. Never returns or
    logs the key value.
    """
    if not api_server_enabled():
        # Endpoint is not available at all when the server is off.
        raise HTTPException(
            status_code=404,
            detail={"error": "not_found", "message": "Not found."},
        )
    key = api_server_key()
    if not key:
        # Enabled but mis-configured — honest 503, never accept an empty key.
        raise HTTPException(
            status_code=503,
            detail={"error": "api_server_key_not_configured",
                    "message": "API server key is not configured."},
        )
    presented = _bearer(authorization)
    if not presented or not hmac.compare_digest(presented, key):
        raise HTTPException(
            status_code=401,
            detail={"error": "invalid_api_key", "message": "Authentication required."},
        )
    return True
