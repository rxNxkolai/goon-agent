"""Approval schemas — VANCE_CORE_API_CONTRACT §7 + SAFETY_AND_APPROVAL_SPEC.

Two contract-compatible mechanisms:
  1. Native autonomy approvals (`/api/v3/autonomy/*`, chat-loop tokens)
  2. OpenClaw bridge approvals (`/api/v3/openclaw/pending|approve`)

This sprint ships the shapes + the native store; full risk classification
and the live OpenClaw `exec.approval.*` binding land in Phase 6.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field


class NativeApproval(BaseModel):
    id: str = Field(default_factory=lambda: f"appr_{uuid.uuid4().hex[:12]}")
    task_id: str | None = None
    kind: Literal["archive_batch", "draft", "generic"] = "generic"
    payload: dict[str, Any] = Field(default_factory=dict)
    created_at: float = Field(default_factory=time.time)
    state: Literal["PENDING", "APPROVED", "DENIED", "EXPIRED"] = "PENDING"


class NativeApproveRequest(BaseModel):
    decision: Literal["approve", "skip"] = "approve"
    edits: dict[str, Any] | None = None


class BridgeApproval(BaseModel):
    approvalId: str
    requestId: str
    toolName: str
    risk: str = "high"
    ageSeconds: float = 0.0
    userId: str | None = None


class BridgeApproveRequest(BaseModel):
    approvalId: str
    approved: bool
    reason: str = ""


class ResumeApprovalRequest(BaseModel):
    approval_token: str
    approved: bool | None = None
    decision: Literal["approve", "deny"] | None = None


ApprovalStatus = Literal["pending", "approved", "denied", "expired", "cancelled"]


class Approval(BaseModel):
    """Full Vance approval object (SAFETY_AND_APPROVAL_SPEC §approval_model).

    `id` doubles as the chat-loop `approval_token` so `/autonomy/resume`
    and the approval routes resolve the same object.
    """

    id: str = Field(default_factory=lambda: f"appr_{uuid.uuid4().hex[:16]}")
    task_id: str
    step_id: str | None = None
    action_type: str = "generic"
    title: str = ""
    summary: str = ""
    reason: str = ""
    risk_level: Literal["high", "blocked"] = "high"
    data_involved: str | None = None
    destination: str | None = None
    proposed_payload: dict[str, Any] = Field(default_factory=dict)
    editable_fields: list[str] = Field(default_factory=list)
    # The payload the task engine should actually act on. Equals
    # `proposed_payload` until an approve-with-edits applies whitelisted
    # changes (see `apply_edits`). Stays None on deny/expire/cancel so an
    # un-approved edit can never reach the task engine.
    applied_payload: dict[str, Any] | None = None
    status: ApprovalStatus = "pending"
    created_at: float = Field(default_factory=time.time)
    resolved_at: float | None = None
    decision_note: str | None = None

    def apply_edits(self, edits: dict[str, Any] | None) -> dict[str, Any]:
        """Merge human edits onto a copy of `proposed_payload`, honest by
        construction:
          * only keys listed in `editable_fields` are applied (others ignored)
          * `risk_level`, `status`, `action_type` are NEVER editable here, so
            an edit can never change the risk class or unlock payment
          * returns the resulting payload (the caller stores it as
            `applied_payload` only on approve)
        """
        result = dict(self.proposed_payload or {})
        if edits:
            allowed = set(self.editable_fields)
            for key, value in edits.items():
                if key in allowed:
                    result[key] = value
        return result

    def public(self) -> dict[str, Any]:
        # No secrets ever live on an Approval; full dump is safe.
        return self.model_dump()
