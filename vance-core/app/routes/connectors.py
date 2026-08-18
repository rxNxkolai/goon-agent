"""Connector routes, /connect/* (general framework, Google first).

Matches the ghost-desktop contract EXACTLY (useGoogle.ts / api/client.ts):
  GET  /connect/google/status      -> {connected, expires_at, scope, account_email, reason}
  GET  /connect/google/start       -> {url}  (400 "Google OAuth is not configured" when env missing)
  GET  /connect/google/callback    -> tiny self-contained HTML that completes the desktop flow
  POST /connect/google/disconnect  -> clears the stored token
  GET  /connect                    -> catalog {connectors:[...], note: ...}
  GET  /connect/{provider}/status  -> generic per-provider status

Honesty:
  * "not_configured" when env/keys are missing (never a crash, never faked).
  * "not_connected" when configured but no token yet.
  * Connectors are an OPTIONAL fast-path, Vance can also operate Gmail,
    Calendar, and Classroom through the browser without a connector.

Auth: status/start/disconnect/list use require_principal. The callback is the
provider redirect target (no Authorization header reaches it), so it validates
a one-time `state` instead and posts no secret back to the page.
"""

from __future__ import annotations

import secrets
import threading
import time
from urllib.parse import quote

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse, JSONResponse

from app.auth import Principal, require_principal
from app.schemas.connectors import (
    ConnectorCatalogResponse,
    ConnectStartResponse,
    DisconnectResponse,
    ProviderStatusResponse,
)
from app.services import connectors as _connectors  # registers built-ins on import

router = APIRouter(prefix="/connect")

# Exact string the desktop maps to friendly copy. Do not change.
_NOT_CONFIGURED_DETAIL = "Google OAuth is not configured"

# One-time OAuth `state` store (CSRF + user binding). In-memory, dev/local; a
# state is single-use and expires. No secrets are stored here, only a random
# token bound to a user_id + provider.
_STATE_TTL_S = 600.0


class _StateStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._states: dict[str, tuple[str, str, float]] = {}  # state -> (provider, user_id, exp)

    def issue(self, provider: str, user_id: str) -> str:
        state = secrets.token_urlsafe(24)
        with self._lock:
            self._prune()
            self._states[state] = (provider, user_id, time.time() + _STATE_TTL_S)
        return state

    def consume(self, state: str) -> tuple[str, str] | None:
        """Validate + single-use the state. Returns (provider, user_id) or None."""
        with self._lock:
            self._prune()
            rec = self._states.pop(state, None)
        if rec is None:
            return None
        provider, user_id, exp = rec
        if time.time() >= exp:
            return None
        return provider, user_id

    def _prune(self) -> None:
        now = time.time()
        dead = [s for s, (_, _, exp) in self._states.items() if now >= exp]
        for s in dead:
            self._states.pop(s, None)


_STATES = _StateStore()


# --- Google ------------------------------------------------------------------
@router.get("/google/status", response_model=ProviderStatusResponse)
async def google_status(p: Principal = Depends(require_principal)) -> dict:
    conn = _connectors.REGISTRY.get("google")
    if conn is None:
        return {"provider": "google", "connected": False, "configured": False,
                "expires_at": None, "scope": None, "account_email": None,
                "reason": "not_configured"}
    return conn.status(p.user_id).public()


@router.get("/google/start", response_model=ConnectStartResponse)
async def google_start(p: Principal = Depends(require_principal)):
    conn = _connectors.REGISTRY.get("google")
    if conn is None or not conn.configured():
        # Exact detail string the desktop maps to friendly copy.
        return JSONResponse({"detail": _NOT_CONFIGURED_DETAIL}, status_code=400)
    state = _STATES.issue("google", p.user_id)
    return {"url": conn.authorize_url(p.user_id, state)}


@router.get("/google/callback")
async def google_callback(code: str = "", state: str = "", error: str = ""):
    """Provider redirect target. Validates `state`, exchanges the code, and
    returns a tiny self-contained HTML page that signals the desktop OAuth flow
    (ghost:oauth-callback) and closes. No secret is ever placed in the page."""
    if error:
        return HTMLResponse(_callback_html(ok=False, reason=quote(error)))
    if not code or not state:
        return HTMLResponse(_callback_html(ok=False, reason="missing_code_or_state"))

    resolved = _STATES.consume(state)
    if resolved is None:
        return HTMLResponse(_callback_html(ok=False, reason="invalid_state"))
    provider, user_id = resolved

    conn = _connectors.REGISTRY.get(provider)
    if conn is None or not conn.configured():
        return HTMLResponse(_callback_html(ok=False, reason="not_configured"))

    try:
        conn.exchange_code(code, user_id)
    except Exception as exc:  # noqa: BLE001, never echo a secret/body
        return HTMLResponse(_callback_html(ok=False, reason="exchange_failed"),
                            status_code=200)
    return HTMLResponse(_callback_html(ok=True, reason=""))


@router.post("/google/disconnect", response_model=DisconnectResponse)
async def google_disconnect(p: Principal = Depends(require_principal)) -> dict:
    conn = _connectors.REGISTRY.get("google")
    cleared = conn.disconnect(p.user_id) if conn is not None else False
    # Honest reason: only report "not_connected" when nothing was cleared.
    # When a real token was removed, reason is null (the disconnect succeeded).
    return {"ok": True, "provider": "google", "cleared": cleared,
            "reason": None if cleared else "not_connected"}


# --- generic catalog + per-provider status -----------------------------------
@router.get("", response_model=ConnectorCatalogResponse)
async def list_connectors(p: Principal = Depends(require_principal)) -> dict:
    items: list[dict] = []
    # Registered (live) connectors first.
    for conn in _connectors.REGISTRY.all():
        st = conn.status(p.user_id)
        items.append(st.list_item())
    # Coming-soon providers, surfaced honestly (configured:false).
    have = {i["provider"] for i in items}
    for prov in _connectors.COMING_SOON:
        if prov not in have:
            items.append({"provider": prov, "connected": False,
                          "configured": False, "reason": "available_soon"})
    items.sort(key=lambda i: i["provider"])
    return {
        "connectors": items,
        "note": ("Connectors are an optional fast-path. Vance can also operate "
                 "Gmail, Calendar, and Classroom through the browser without a "
                 "connector."),
    }


@router.get("/{provider}/status", response_model=ProviderStatusResponse)
async def provider_status(provider: str,
                          p: Principal = Depends(require_principal)) -> dict:
    conn = _connectors.REGISTRY.get(provider)
    if conn is None:
        # Unknown / planned provider, honest, never a crash.
        reason = ("available_soon" if provider in _connectors.COMING_SOON
                  else "unknown_provider")
        return {"provider": provider, "connected": False, "configured": False,
                "expires_at": None, "scope": None, "account_email": None,
                "reason": reason}
    return conn.status(p.user_id).public()


# --- callback HTML (no secrets; self-contained) ------------------------------
def _callback_html(*, ok: bool, reason: str) -> str:
    """Minimal page: notifies the opener / Electron bridge that the OAuth flow
    finished, then closes. Carries only ok/reason flags, never a token."""
    status_word = "Connected" if ok else "Could not connect"
    detail = "" if ok else f" ({reason})" if reason else ""
    ok_js = "true" if ok else "false"
    reason_js = reason.replace("'", "")
    return (
        "<!doctype html><html><head><meta charset=\"utf-8\">"
        "<title>Vance</title>"
        "<style>body{font-family:system-ui,Segoe UI,sans-serif;background:#0b0b0c;"
        "color:#e8e6e1;display:flex;align-items:center;justify-content:center;"
        "height:100vh;margin:0}.box{text-align:center;max-width:380px;padding:24px}"
        "h1{font-size:18px;font-weight:600;margin:0 0 8px}p{opacity:.7;font-size:13px;"
        "margin:0}</style></head><body><div class=\"box\">"
        f"<h1>{status_word}{detail}</h1>"
        "<p>You can close this window and return to Vance.</p></div>"
        "<script>(function(){try{"
        f"var ok={ok_js};var reason='{reason_js}';"
        "var msg={type:'ghost:oauth-callback',provider:'google',ok:ok,reason:reason};"
        "if(window.opener){window.opener.postMessage(msg,'*');}"
        "if(window.electronAPI&&window.electronAPI.oauthCallback){"
        "window.electronAPI.oauthCallback(msg);}"
        "}catch(e){}setTimeout(function(){try{window.close();}catch(e){}},1200);"
        "})();</script></body></html>"
    )
