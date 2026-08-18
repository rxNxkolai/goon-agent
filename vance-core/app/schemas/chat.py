"""Chat request/response schemas — VANCE_CORE_API_CONTRACT §3.

Shapes mirror what ghost-desktop's `useChat` sends/expects so the existing
frontend keeps working unchanged. Vance Core owns the contract; OpenClaw is
never exposed through these shapes.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

AutonomyMode = Literal["ASK_ALWAYS", "AUTO_SAFE", "AUTO_MEDIUM", "POWER"]


class ModelSelection(BaseModel):
    provider: str | None = None
    model: str | None = None
    profile: str | None = None


class ProjectContext(BaseModel):
    project_id: str | None = None
    project_name: str | None = None
    project_instructions: str | None = None
    accumulated_context: str | None = None


class ChatRequest(BaseModel):
    message: str
    autonomy_mode: AutonomyMode = "ASK_ALWAYS"
    request_id: str
    model_selection: ModelSelection | None = None
    project_context: ProjectContext | None = None
    persona: dict[str, Any] | None = None
    preset_id: str | None = None
    agent_context: dict[str, Any] | None = None
    attachments: list[dict[str, Any]] | None = None
    skill_ids: list[str] | None = None
    # tolerated alias some callers use
    project_id: str | None = None
    stream: bool | None = None
    # Phase 7: optional per-task budget override (test/advanced; the
    # frontend never sends this — additive, ignored by the contract).
    budget: dict[str, Any] | None = None
    # Governor: optional autonomy scope grant for this task (additive; only
    # honored when VANCE_AUTONOMY_SCOPES_ENABLED is on). Plain JSON dict,
    # see app.services.autonomy_scope.scope_from_dict for the shape.
    autonomy_scope: dict[str, Any] | None = None


class PlanStep(BaseModel):
    id: str
    title: str
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    risk: Literal["safe", "medium", "high"] = "safe"
    requires_approval: bool = False
    depends_on: list[str] | None = None
    condition: str | None = None
    status: str | None = None
    retry_count: int | None = None
    max_retries: int | None = None
    output: Any | None = None


class ChatResponse(BaseModel):
    reply: str
    request_id: str | None = None
    kind: Literal["normal", "plan", "approval", "clarify"] = "normal"
    tool_call: dict[str, Any] | None = None
    plan: list[PlanStep] | None = None
    tool_result: dict[str, Any] | None = None
    pending_approval: dict[str, Any] | None = None
    activity: list[dict[str, Any]] | None = None
    clarify: dict[str, Any] | None = None
    provider_error: dict[str, Any] | None = None
    handled_by: str | None = None
    is_fallback: bool | None = None
