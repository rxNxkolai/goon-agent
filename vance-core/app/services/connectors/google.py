"""Google connector, read-only OAuth (Gmail, Calendar, Classroom).

This is the OPTIONAL fast-path for Google. Vance can already read Gmail,
Calendar, and Classroom through the browser (computer-use) without this
connector. Linking an account here simply offers a faster read-only API path.

Scopes are read-only by design:
  * gmail.readonly
  * calendar.readonly
  * classroom.courses.readonly
  * classroom.coursework.me.readonly

Config (from env; absent -> NOT configured, never a crash):
  * GOOGLE_OAUTH_CLIENT_ID
  * GOOGLE_OAUTH_CLIENT_SECRET
  * GOOGLE_OAUTH_REDIRECT_URI

Token exchange uses the Python standard library (urllib) so the connector adds
no new dependency. Network is only touched inside exchange_code (the OAuth
callback path); status() and authorize_url() never make a network call.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

from app.services.connectors.base import (
    CRED_STORE,
    Connector,
    ProviderStatus,
    StoredToken,
)

PROVIDER = "google"

# Read-only scopes only. No send, no write, no modify.
SCOPES = (
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/classroom.courses.readonly",
    "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
)

_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo"


def _client_id() -> str:
    # Prefer the explicit OAuth names; fall back to the legacy GOOGLE_CLIENT_ID
    # the founder env may already define (config.env_presence references it).
    return (os.environ.get("GOOGLE_OAUTH_CLIENT_ID", "").strip()
            or os.environ.get("GOOGLE_CLIENT_ID", "").strip())


def _client_secret() -> str:
    return (os.environ.get("GOOGLE_OAUTH_CLIENT_SECRET", "").strip()
            or os.environ.get("GOOGLE_CLIENT_SECRET", "").strip())


def _redirect_uri() -> str:
    return os.environ.get("GOOGLE_OAUTH_REDIRECT_URI", "").strip()


class GoogleConnector(Connector):
    provider = PROVIDER

    def configured(self) -> bool:
        """All three OAuth env values must be present to run the flow."""
        return bool(_client_id() and _client_secret() and _redirect_uri())

    def status(self, user_id: str) -> ProviderStatus:
        configured = self.configured()
        if not configured:
            # Honest: cannot connect because the build has no OAuth credentials.
            return ProviderStatus(
                provider=PROVIDER, connected=False, configured=False,
                reason="not_configured",
            )
        tok = CRED_STORE.get(PROVIDER, user_id)
        if tok is None or not tok.access_token:
            return ProviderStatus(
                provider=PROVIDER, connected=False, configured=True,
                reason="not_connected",
            )
        return ProviderStatus(
            provider=PROVIDER,
            connected=True,
            configured=True,
            expires_at=tok.expires_at_iso(),
            scope=tok.scope or " ".join(SCOPES),
            account_email=tok.account_email or None,
            reason=None,
        )

    def authorize_url(self, user_id: str, state: str) -> str:
        """Build the Google consent URL. The caller MUST check configured()
        first (the route returns the contract 400 when not configured)."""
        params = {
            "client_id": _client_id(),
            "redirect_uri": _redirect_uri(),
            "response_type": "code",
            "scope": " ".join(SCOPES),
            "access_type": "offline",
            "include_granted_scopes": "true",
            "prompt": "consent",
            "state": state,
        }
        return f"{_AUTH_ENDPOINT}?{urllib.parse.urlencode(params)}"

    def exchange_code(self, code: str, user_id: str) -> StoredToken:
        """Exchange the auth code for a token, fetch the account email, persist.

        Uses stdlib urllib. Raises RuntimeError on any failure so the route can
        report an honest error rather than a fabricated success.
        """
        if not self.configured():
            raise RuntimeError("not_configured")

        data = urllib.parse.urlencode({
            "code": code,
            "client_id": _client_id(),
            "client_secret": _client_secret(),
            "redirect_uri": _redirect_uri(),
            "grant_type": "authorization_code",
        }).encode("utf-8")

        payload = self._post_form(_TOKEN_ENDPOINT, data)
        access_token = str(payload.get("access_token", "")).strip()
        if not access_token:
            raise RuntimeError("token_exchange_failed")
        refresh_token = str(payload.get("refresh_token", "")).strip()
        expires_in = float(payload.get("expires_in", 0) or 0)
        scope = str(payload.get("scope", "")).strip() or " ".join(SCOPES)
        expires_at = time.time() + expires_in if expires_in else 0.0

        account_email = self._fetch_email(access_token)

        tok = StoredToken(
            provider=PROVIDER,
            user_id=user_id,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=expires_at,
            scope=scope,
            account_email=account_email,
        )
        CRED_STORE.put(tok)
        return tok

    # --- network helpers (stdlib; only used on the callback path) ----------
    @staticmethod
    def _post_form(url: str, data: bytes) -> dict:
        req = urllib.request.Request(
            url, data=data,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310
                body = resp.read().decode("utf-8")
            return json.loads(body) if body else {}
        except urllib.error.HTTPError as exc:  # noqa: BLE001
            # Do not surface response bodies (may echo back a secret).
            raise RuntimeError(f"token_endpoint_http_{exc.code}") from None
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"token_endpoint_{type(exc).__name__}") from None

    @staticmethod
    def _fetch_email(access_token: str) -> str:
        """Best-effort account email lookup. Never raises, the connection is
        still valid without it."""
        req = urllib.request.Request(
            _USERINFO_ENDPOINT,
            headers={"Authorization": f"Bearer {access_token}"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310
                body = resp.read().decode("utf-8")
            data = json.loads(body) if body else {}
            return str(data.get("email", "")).strip()
        except Exception:  # noqa: BLE001
            return ""


GOOGLE_CONNECTOR = GoogleConnector()
