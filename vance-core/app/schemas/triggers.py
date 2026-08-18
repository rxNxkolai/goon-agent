"""Trigger / event-system schemas.

Pydantic request/response models for the /api/v3/triggers surface. Trigger
prompts are user-authored text (no secrets). The webhook_token is a random
handle, never a credential, and is reduced to a presence boolean in list views.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

TriggerType = Literal["schedule", "poll", "webhook", "watch_file", "manual"]


class BoundaryScope(BaseModel):
    """Allowed surface a downstream executor must honor (references trust_rules).
    Empty = deny-by-default; this never widens what the sandbox permits."""
    allowed_domains: list[str] = Field(default_factory=list)
    allowed_action_classes: list[str] = Field(default_factory=list)


class CreateTriggerRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    type: TriggerType = "manual"
    target_prompt: str = Field(default="", max_length=8192)
    target_playbook_id: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    boundary_scope: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True


class TriggerView(BaseModel):
    """Client-safe trigger view. ``webhook_token`` is intentionally absent, only
    ``webhook_configured`` (bool) and ``webhook_hint`` (last 4) are exposed."""
    id: str
    name: str
    type: TriggerType
    target_prompt: str = ""
    target_playbook_id: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    boundary_scope: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True
    paused: bool = False
    state: str = "active"
    webhook_configured: bool = False
    webhook_hint: str | None = None
    created_at: float = 0.0
    last_fire_ts: float = 0.0
    last_status: str = ""
    fire_count: int = 0
