"""Approval engine — request / wait / resolve (SAFETY_AND_APPROVAL_SPEC).

Bridges a paused task coroutine and a human decision arriving over an
HTTP route. `request()` creates a pending Approval; `wait()` blocks the
task until approve/deny/cancel or TTL expiry; routes call `resolve()`.

Nothing is auto-approved. Timeout = auto-deny ceiling (never auto-approve
on timeout). The engine never executes the underlying action — it only
gates it; the task engine performs (or refuses) the action by decision.
"""

from __future__ import annotations

import os

from app.schemas.approvals import Approval
from app.services.approval_store import APPROVAL_STORE

# Prod default ~30 min; tests override via env / param.
DEFAULT_WAIT_S = float(os.environ.get("VANCE_APPROVAL_TIMEOUT_S", "1800"))


def request_approval(
    *,
    task_id: str,
    action_type: str,
    title: str,
    summary: str,
    reason: str,
    risk_level: str = "high",
    destination: str | None = None,
    data_involved: str | None = None,
    proposed_payload: dict | None = None,
    editable_fields: list[str] | None = None,
    step_id: str | None = None,
) -> Approval:
    appr = Approval(
        task_id=task_id,
        step_id=step_id,
        action_type=action_type,
        title=title,
        summary=summary,
        reason=reason,
        risk_level="blocked" if risk_level == "blocked" else "high",
        destination=destination,
        data_involved=data_involved,
        proposed_payload=proposed_payload or {},
        editable_fields=editable_fields or [],
    )
    return APPROVAL_STORE.create(appr)


async def wait_for_decision(approval_id: str, timeout: float | None = None
                            ) -> tuple[str, str | None]:
    """Returns (decision, note). decision ∈ approved|denied|expired|cancelled."""
    return await APPROVAL_STORE.wait(approval_id, timeout or DEFAULT_WAIT_S)


def resolve(approval_id: str, decision: str, note: str | None = None,
            edits: dict | None = None) -> Approval | None:
    """decision ∈ approve|deny|cancel (or *d forms). None if unknown/closed.

    `edits` (optional) are whitelisted onto the proposed payload on approve
    only — see ApprovalStore.resolve / Approval.apply_edits.
    """
    return APPROVAL_STORE.resolve(approval_id, decision, note, edits=edits)


def get(approval_id: str) -> Approval | None:
    return APPROVAL_STORE.get(approval_id)


def list_pending() -> list[Approval]:
    return APPROVAL_STORE.list_pending()


def for_task(task_id: str) -> list[Approval]:
    return APPROVAL_STORE.for_task(task_id)
