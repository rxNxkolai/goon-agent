"""Connector API schemas (pydantic).

These mirror the desktop contract (useGoogle.ts / api/client.ts):
  GoogleStatusResponse {connected, expires_at, scope, account_email?, reason?}

`reason` is honest: "not_configured" (env/keys missing), "not_connected" (no
token yet), or null when connected.
"""

from __future__ import annotations

from pydantic import BaseModel


class ProviderStatusResponse(BaseModel):
    """Status for one provider. Matches the desktop GoogleStatusResponse shape;
    the extra `provider`/`configured` fields are additive and harmless to the
    existing typed client."""

    provider: str
    connected: bool
    configured: bool
    expires_at: str | None = None
    scope: str | None = None
    account_email: str | None = None
    reason: str | None = None


class ConnectStartResponse(BaseModel):
    url: str


class ConnectorListItem(BaseModel):
    provider: str
    connected: bool
    configured: bool
    reason: str | None = None


class ConnectorCatalogResponse(BaseModel):
    connectors: list[ConnectorListItem]
    note: str


class DisconnectResponse(BaseModel):
    ok: bool
    provider: str
    cleared: bool = False
    reason: str | None = None
