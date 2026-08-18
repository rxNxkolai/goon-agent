"""SSE event schemas — VANCE_CORE_API_CONTRACT §4.

Two independent channels:
  A. Execution stream `/stream/{request_id}` — 15-event taxonomy +
     terminal `stream_end`, each `data` JSON is an `ExecutionEvent`.
  B. Task stream `/api/v3/tasks/{id}/stream` — `task`/`log`/`complete`/`error`.

The internal hub speaks a richer Vance vocabulary (see INTERNAL_KINDS);
`map_internal_to_execution()` translates it into the contract §4A type so
the existing ghost-desktop `useExecutionStream` keeps working unchanged.
"""

from __future__ import annotations

import time
import uuid
from typing import Any

from pydantic import BaseModel, Field

# Contract §4A execution event_type set (frontend `useExecutionStream`).
EXECUTION_EVENT_TYPES = {
    "workflow_started",
    "workflow_completed",
    "workflow_failed",
    "step_started",
    "step_succeeded",
    "step_failed",
    "step_retrying",
    "step_waiting_approval",
    "step_cancelled",
    "step_feedback",
    "agent_reasoning",
    "screenshot_available",
    "browser_state_updated",
    "computer_state_updated",
    "heartbeat",
}
TERMINAL_EVENT = "stream_end"

# Internal Vance hub vocabulary (mission spec) -> contract §4A type.
INTERNAL_KINDS = {
    "task_created",
    "planning_started",
    "plan_ready",
    "agent_selected",
    "execution_mode_selected",
    "tool_started",
    "tool_log",
    "tool_completed",
    "approval_required",
    "approval_resolved",
    "usage",
    "budget_warning",
    "budget_exceeded",
    "task_completed",
    "task_failed",
    "runtime_degraded",
}

_INTERNAL_TO_EXECUTION = {
    "task_created": "workflow_started",
    "planning_started": "agent_reasoning",
    "plan_ready": "agent_reasoning",
    "agent_selected": "agent_reasoning",
    "execution_mode_selected": "agent_reasoning",
    "tool_started": "step_started",
    "tool_log": "step_feedback",
    "tool_completed": "step_succeeded",
    "approval_required": "step_waiting_approval",
    "approval_resolved": "step_feedback",
    "usage": "agent_reasoning",
    "budget_warning": "step_feedback",
    "budget_exceeded": "workflow_failed",
    "task_completed": "workflow_completed",
    "task_failed": "workflow_failed",
    "runtime_degraded": "workflow_failed",
}


class ExecutionEvent(BaseModel):
    """Contract §4A `data` payload shape."""

    event_id: str = Field(default_factory=lambda: uuid.uuid4().hex)
    timestamp: float = Field(default_factory=time.time)
    event_type: str = "heartbeat"
    request_id: str = ""
    user_id: str | None = None
    workflow_id: str | None = None
    step_id: str | None = None
    tool_name: str | None = None
    summary: str = ""
    status: str | None = None
    risk: str | None = None
    retry_count: int = 0
    screenshot_url: str | None = None
    current_url: str | None = None
    page_title: str | None = None
    step_index: int = 0
    total_steps: int = 0
    metadata: dict[str, Any] = Field(default_factory=dict)


def map_internal_to_execution(internal_kind: str) -> str:
    return _INTERNAL_TO_EXECUTION.get(internal_kind, "agent_reasoning")
