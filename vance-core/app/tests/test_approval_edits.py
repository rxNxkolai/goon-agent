"""Edit-then-run approval verb — backend surface + apply (honest by construction).

Proves the "Edit then run" verb the frontend already renders is real:
  * the pending shape exposes `editable_fields` + `proposed_payload` so the FE
    knows which fields to offer and how to prefill them
  * approve-with-edits applies the human's edits to the payload the task engine
    will act on (`applied_payload`), restricted to the whitelist
  * edits NEVER apply on deny, NEVER change the risk class, NEVER unlock payment
"""

from __future__ import annotations

from app.services import approval_engine
from app.tests.conftest import DEV


def _mk_editable(task_id: str = "edit-task"):
    """A high-risk approval whose body is editable (mirrors the email draft
    flow in task_engine._high_risk_flow)."""
    return approval_engine.request_approval(
        task_id=task_id, action_type="send_email",
        title="Approve: send email", summary="send email to teacher",
        reason="high", risk_level="high", destination="teacher",
        proposed_payload={"body": "Original draft body", "subject": "Hi"},
        editable_fields=["body"],
    )


def test_pending_shape_exposes_editable_fields_and_payload(client):
    """The FE shows the Edit verb only when editable_fields is non-empty, and
    needs proposed_payload to prefill the form."""
    appr = _mk_editable("edit-shape")
    body = client.get("/api/v3/autonomy/pending_approvals", headers=DEV).json()
    row = next(x for x in body["approvals"] if x["id"] == appr.id)
    assert row["payload"]["editable_fields"] == ["body"]
    assert row["payload"]["proposed_payload"]["body"] == "Original draft body"


def test_approve_with_edits_applies_to_payload(client):
    """Request approval with an editable body -> approve with edits -> the
    applied payload reflects the edit."""
    appr = _mk_editable("edit-apply")
    # Pre-condition: nothing applied while pending.
    assert appr.applied_payload is None

    r = client.post(f"/api/v3/autonomy/approve/{appr.id}", headers=DEV,
                    json={"decision": "approve",
                          "edits": {"body": "Edited by the human before send"}})
    assert r.status_code == 200
    assert r.json()["state"] == "APPROVED"

    resolved = approval_engine.get(appr.id)
    assert resolved.status == "approved"
    # The edit landed on the payload the task engine acts on.
    assert resolved.applied_payload["body"] == "Edited by the human before send"
    # Non-edited fields are preserved from the proposal.
    assert resolved.applied_payload["subject"] == "Hi"
    # The original proposal is left intact (audit trail).
    assert resolved.proposed_payload["body"] == "Original draft body"


def test_approve_with_edits_via_richer_route(client):
    """The richer /approvals/{id}/approve route forwards edits too."""
    appr = _mk_editable("edit-richer")
    r = client.post(f"/api/v3/approvals/{appr.id}/approve", headers=DEV,
                    json={"edits": {"body": "Richer-route edit"}})
    assert r.status_code == 200
    assert approval_engine.get(appr.id).applied_payload["body"] == "Richer-route edit"


def test_edits_ignored_on_deny(client):
    """An edit on a DENY never reaches the task engine — applied_payload stays
    None so a denied-but-edited action can never proceed."""
    appr = _mk_editable("edit-deny")
    r = client.post(f"/api/v3/autonomy/approve/{appr.id}", headers=DEV,
                    json={"decision": "skip",
                          "edits": {"body": "should never be applied"}})
    assert r.status_code == 200
    assert r.json()["state"] == "DENIED"
    resolved = approval_engine.get(appr.id)
    assert resolved.status == "denied"
    assert resolved.applied_payload is None


def test_edits_outside_whitelist_are_dropped(client):
    """Only editable_fields keys apply; everything else (incl. risk-bearing
    fields) is ignored — honest by construction."""
    appr = _mk_editable("edit-whitelist")
    client.post(f"/api/v3/autonomy/approve/{appr.id}", headers=DEV,
                json={"decision": "approve",
                      "edits": {"body": "ok edit",
                                "subject": "NOT whitelisted",
                                "risk_level": "safe",
                                "action_type": "free_action",
                                "destination": "attacker@example.com"}})
    resolved = approval_engine.get(appr.id)
    # Whitelisted field applied.
    assert resolved.applied_payload["body"] == "ok edit"
    # Non-whitelisted payload key keeps the proposed value.
    assert resolved.applied_payload["subject"] == "Hi"
    # Risk class and destination are immutable via edits — never unlocked.
    assert resolved.risk_level == "high"
    assert resolved.action_type == "send_email"
    assert resolved.destination == "teacher"
    # Risk-bearing keys never leak into the applied payload.
    assert "risk_level" not in resolved.applied_payload
    assert "action_type" not in resolved.applied_payload


def test_approve_without_edits_mirrors_proposed(client):
    """Approving with no edits still yields applied_payload == proposed_payload
    so downstream code has a single source of truth."""
    appr = _mk_editable("edit-none")
    client.post(f"/api/v3/autonomy/approve/{appr.id}", headers=DEV,
                json={"decision": "approve"})
    resolved = approval_engine.get(appr.id)
    assert resolved.applied_payload == resolved.proposed_payload
