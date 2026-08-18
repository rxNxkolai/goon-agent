"""Connector framework, base ABC, registry, and a per-user credential store.

A connector is an OPTIONAL fast-path. Vance can already operate Gmail, Calendar,
and Classroom through the browser (computer-use) without any connector at all.
A connector simply gives a faster read-only API surface when the user chooses to
link an account. Nothing here ever performs a write, a send, or a payment.

Design (mirrors the scheduler service idiom):
  * dataclass status model + JSON persistence under app/storage/connectors/
  * threading.Lock around the in-memory cache
  * module-level UPPERCASE singletons (REGISTRY, CRED_STORE)
  * public() dicts only, secrets are NEVER logged or returned to clients

Credentials at rest: tokens are stored per user_id in a small JSON file. They
are lightly obfuscated (base64) so a casual glance at disk does not reveal a
bearer token. This is obfuscation, not encryption, it is honest about that.
Real secrets never appear in logs or in any API response body.
"""

from __future__ import annotations

import base64
import json
import os
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


# --- storage location --------------------------------------------------------
def _store_dir() -> str:
    env = os.environ.get("VANCE_CONNECTORS_STORE_DIR", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # app/
    return os.path.join(here, "storage", "connectors")


def _obfuscate(value: str) -> str:
    """Light base64 obfuscation so a raw token is not plainly readable at rest.
    Honest naming: this is NOT encryption."""
    return base64.b64encode(value.encode("utf-8")).decode("ascii")


def _deobfuscate(value: str) -> str:
    try:
        return base64.b64decode(value.encode("ascii")).decode("utf-8")
    except Exception:  # noqa: BLE001
        return ""


# --- generic provider status -------------------------------------------------
@dataclass
class ProviderStatus:
    """Generic, provider-agnostic connection status. `reason` is honest:
    "not_configured" (env/keys missing), "not_connected" (configured but no
    token), or None when connected."""

    provider: str
    connected: bool = False
    configured: bool = False
    expires_at: str | None = None
    scope: str | None = None
    account_email: str | None = None
    reason: str | None = None

    def public(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "connected": self.connected,
            "configured": self.configured,
            "expires_at": self.expires_at,
            "scope": self.scope,
            "account_email": self.account_email,
            "reason": self.reason,
        }

    def list_item(self) -> dict[str, Any]:
        """Compact shape for the GET /connect catalog."""
        return {
            "provider": self.provider,
            "connected": self.connected,
            "configured": self.configured,
            "reason": self.reason,
        }


# --- stored credential record ------------------------------------------------
@dataclass
class StoredToken:
    """One provider token for one user. Secret material is obfuscated at rest
    and never serialized into any public()/log output."""

    provider: str
    user_id: str
    access_token: str = ""
    refresh_token: str = ""
    expires_at: float = 0.0          # epoch seconds; 0 = unknown
    scope: str = ""
    account_email: str = ""
    created_at: float = field(default_factory=time.time)

    def expires_at_iso(self) -> str | None:
        if not self.expires_at:
            return None
        try:
            return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.expires_at))
        except Exception:  # noqa: BLE001
            return None

    def to_disk(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "user_id": self.user_id,
            "access_token": _obfuscate(self.access_token) if self.access_token else "",
            "refresh_token": _obfuscate(self.refresh_token) if self.refresh_token else "",
            "expires_at": self.expires_at,
            "scope": self.scope,
            "account_email": self.account_email,
            "created_at": self.created_at,
        }

    @classmethod
    def from_disk(cls, raw: dict[str, Any]) -> "StoredToken":
        return cls(
            provider=str(raw.get("provider", "")),
            user_id=str(raw.get("user_id", "")),
            access_token=_deobfuscate(str(raw.get("access_token", ""))),
            refresh_token=_deobfuscate(str(raw.get("refresh_token", ""))),
            expires_at=float(raw.get("expires_at", 0.0) or 0.0),
            scope=str(raw.get("scope", "")),
            account_email=str(raw.get("account_email", "")),
            created_at=float(raw.get("created_at", time.time()) or time.time()),
        )


class CredentialStore:
    """Per-user, per-provider token store with JSON persistence. Thread-safe.

    File layout: one JSON file per provider under app/storage/connectors/,
    keyed by user_id. No secrets are ever logged. The on-disk token is
    obfuscated (base64), not encrypted, stated plainly.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        # cache[provider][user_id] = StoredToken
        self._cache: dict[str, dict[str, StoredToken]] = {}
        self._loaded: set[str] = set()

    def _path(self, provider: str) -> str:
        return os.path.join(_store_dir(), f"{provider}.json")

    def _ensure_loaded(self, provider: str) -> None:
        if provider in self._loaded:
            return
        path = self._path(provider)
        bucket: dict[str, StoredToken] = {}
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    for raw in json.load(fh):
                        tok = StoredToken.from_disk(raw)
                        if tok.user_id:
                            bucket[tok.user_id] = tok
        except Exception:  # noqa: BLE001, corrupt store must not crash boot
            bucket = {}
        self._cache[provider] = bucket
        self._loaded.add(provider)

    def _persist(self, provider: str) -> None:
        path = self._path(provider)
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            bucket = self._cache.get(provider, {})
            with open(path, "w", encoding="utf-8") as fh:
                json.dump([t.to_disk() for t in bucket.values()], fh, indent=2)
        except Exception:  # noqa: BLE001, best-effort local persistence
            pass

    def get(self, provider: str, user_id: str) -> StoredToken | None:
        with self._lock:
            self._ensure_loaded(provider)
            return self._cache.get(provider, {}).get(user_id)

    def put(self, token: StoredToken) -> None:
        with self._lock:
            self._ensure_loaded(token.provider)
            self._cache.setdefault(token.provider, {})[token.user_id] = token
            self._persist(token.provider)

    def delete(self, provider: str, user_id: str) -> bool:
        with self._lock:
            self._ensure_loaded(provider)
            existed = self._cache.get(provider, {}).pop(user_id, None) is not None
            if existed:
                self._persist(provider)
            return existed


# --- connector ABC + registry ------------------------------------------------
class Connector(ABC):
    """A read-only account connector. Provides OAuth start/exchange and status.

    Implementations must NEVER expose secret material via status() or any other
    public method, and must report `not_configured` (not crash) when their env
    credentials are missing.
    """

    provider: str = "connector"

    @abstractmethod
    def configured(self) -> bool:
        """True when the connector has the env config it needs to run OAuth."""

    @abstractmethod
    def status(self, user_id: str) -> ProviderStatus:
        """Honest connection status for one user."""

    @abstractmethod
    def authorize_url(self, user_id: str, state: str) -> str:
        """Build the provider consent URL. Caller validates `configured()` first."""

    @abstractmethod
    def exchange_code(self, code: str, user_id: str) -> StoredToken:
        """Exchange an auth code for a token and persist it. Raises on failure."""

    def disconnect(self, user_id: str) -> bool:
        """Clear the stored token for this user. Default uses the shared store."""
        return CRED_STORE.delete(self.provider, user_id)


class Registry:
    """Module-level connector registry."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._connectors: dict[str, Connector] = {}

    def register(self, connector: Connector) -> None:
        with self._lock:
            self._connectors[connector.provider] = connector

    def get(self, provider: str) -> Connector | None:
        with self._lock:
            return self._connectors.get(provider)

    def providers(self) -> list[str]:
        with self._lock:
            return sorted(self._connectors.keys())

    def all(self) -> list[Connector]:
        with self._lock:
            return list(self._connectors.values())


CRED_STORE = CredentialStore()
REGISTRY = Registry()
