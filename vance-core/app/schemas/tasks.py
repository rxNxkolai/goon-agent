"""Durable task schema — VANCE_CORE_API_CONTRACT §5.

`BackendTask` is the exact shape ghost-desktop's task hooks
(`useBackendTasks`/`useTasksV2`/`useActiveTasks`) poll. Epoch **seconds**
for all `*_at`. Statuses are the contract set; the internal task engine
tracks a richer lifecycle and maps down to these on serialization.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

# Contract statuses (what the frontend understands).
TaskStatus = Literal[
    "queued",
    "running",
    "cancelling",
    "cancel_requested",
    "pause_requested",
    "waiting_approval",
    "paused",
    "cost_capped",
    "succeeded",
    "failed",
    "cancelled",
    "interrupted",
]

RiskTier = Literal["low", "medium", "high"]

LogLevel = Literal["info", "warn", "error", "debug", "tool"]


class BackendTaskLog(BaseModel):
    id: int | None = None
    ts: float = Field(default_factory=time.time)
    level: LogLevel = "info"
    message: str = ""
    data: dict[str, Any] | None = None


class BackendTask(BaseModel):
    id: str = Field(default_factory=lambda: f"task_{uuid.uuid4().hex[:16]}")
    status: TaskStatus = "queued"
    title: str = ""
    description: str = ""
    user_prompt: str = ""
    created_at: float = Field(default_factory=time.time)
    updated_at: float = Field(default_factory=time.time)
    last_event_at: float = Field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    current_step: int = 0
    total_steps: int = 0
    step_title: str = ""
    retry_count: int = 0
    max_retries: int = 0
    status_reason: str = ""
    result_summary: str = ""
    error_message: str = ""
    risk_tier: RiskTier = "low"
    requires_approval: bool = False
    parent_task_id: str | None = None
    state_json: dict[str, Any] = Field(default_factory=dict)
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    progress_meta: dict[str, Any] = Field(default_factory=dict)
    revision: int = 0
    logs: list[BackendTaskLog] | None = None


class CreateTaskRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=8192)
    title: str | None = None
    description: str | None = None
    risk_tier: RiskTier | None = None
    requires_approval: bool | None = None
    metadata: dict[str, Any] | None = None
