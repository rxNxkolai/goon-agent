"""Settings + BYOK model-key schemas.

Response models are MASKED: they expose only a presence boolean and the last 4
chars of the key, never the secret. The request model carries the secret
(`api_key`) but it is never echoed back in any response.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

Provider = Literal["openai", "anthropic", "openai_compatible"]


class PrefsView(BaseModel):
    """Non-secret preferences. Never contains a key."""
    provider: str = ""
    base_url: str = ""
    model: str = ""
    autonomy_level: str = "strict"
    flags: dict[str, Any] = Field(default_factory=dict)


class UpdatePrefsRequest(BaseModel):
    """Patch for non-secret prefs. An `api_key` here would be ignored by the
    service, but the field is intentionally absent so it can never be set via
    this path."""
    provider: str | None = None
    base_url: str | None = None
    model: str | None = None
    autonomy_level: str | None = None
    flags: dict[str, Any] | None = None


class ModelKeyStatus(BaseModel):
    """Masked model-key status. No secret ever appears here."""
    configured: bool = False
    provider: str = ""
    base_url: str = ""
    model: str = ""
    last4: str = ""
    source: str = "not_configured"


class SetModelKeyRequest(BaseModel):
    """Carries the secret. `api_key` is consumed by the service and NEVER
    returned in any response model."""
    provider: Provider
    api_key: str = Field(min_length=1)
    base_url: str | None = None
    model: str | None = None


class SetModelKeyResponse(BaseModel):
    ok: bool = True
    applied: bool = False
    note: str = ""
    model_key: ModelKeyStatus


class TestKeyRequest(BaseModel):
    """Optional overrides for a test probe. With no body the saved creds are
    used. `api_key` is used only for the probe and never persisted/echoed."""
    provider: Provider | None = None
    api_key: str | None = None
    base_url: str | None = None


class TestKeyResponse(BaseModel):
    ok: bool
    reason: str
    provider: str


class SettingsView(BaseModel):
    settings: PrefsView
    model_key: ModelKeyStatus
