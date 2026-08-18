"""Approval routes — list/pending/approve/deny + autonomy compat (JWT)."""

from __future__ import annotations

from app.services import approval_engine
from app.tests.conftest import DEV


def _mk(task_id="rt-task"):
    return approval_engine.request_approval(
        task_id=task_id, action_type="send_email", title="Approve: send email",
        summary="send email to teacher", reason="high", risk_level="high",
        destination="teacher")


def test_approvals_list_and_pending(client):
    a = _mk("rt-list")
    r = client.get("/api/v3/approvals", headers=DEV)
    assert r.status_code == 200
    assert any(x["id"] == a.id for x in r.json()["approvals"])
    p = client.get("/api/v3/approvals/pending", headers=DEV)
    assert any(x["id"] == a.id for x in p.json()["approvals"])


def test_approve_route(client):
    a = _mk("rt-appr")
    r = client.post(f"/api/v3/approvals/{a.id}/approve", headers=DEV, json={})
    assert r.status_code == 200
    assert r.json()["approval"]["status"] == "approved"
    # Cannot re-resolve a closed approval.
    r2 = client.post(f"/api/v3/approvals/{a.id}/deny", headers=DEV, json={})
    assert r2.status_code == 404


def test_deny_route(client):
    a = _mk("rt-deny")
    r = client.post(f"/api/v3/approvals/{a.id}/deny", headers=DEV, json={})
    assert r.json()["approval"]["status"] == "denied"


def test_autonomy_native_compat(client):
    a = _mk("rt-native")
    pend = client.get("/api/v3/autonomy/pending_approvals", headers=DEV)
    assert any(x["id"] == a.id for x in pend.json()["approvals"])
    ap = client.post(f"/api/v3/autonomy/approve/{a.id}", headers=DEV,
                      json={"decision": "approve"})
    assert ap.status_code == 200
    assert ap.json()["state"] == "APPROVED"


def test_autonomy_resume_token(client):
    a = _mk("rt-resume")
    r = client.post("/autonomy/resume", headers=DEV,
                    json={"approval_token": a.id, "approved": False})
    assert r.status_code == 200
    assert approval_engine.get(a.id).status == "denied"


def test_task_approvals_route(client):
    from app.schemas.tasks import BackendTask
    from app.services.task_store import TASK_STORE
    t = BackendTask(user_prompt="x")
    TASK_STORE.create(t)
    a = _mk(t.id)
    r = client.get(f"/api/v3/tasks/{t.id}/approvals")
    assert r.status_code == 200
    assert r.json()["count"] == 1
    assert r.json()["approvals"][0]["id"] == a.id


def test_approvals_require_jwt(client):
    assert client.get("/api/v3/approvals").status_code == 401
    assert client.get("/api/v3/approvals/pending").status_code == 401


def test_native_shape_exposes_browser_domain_and_class(client):
    """A browser approval surfaces domain + bare action_class so the UI can
    offer a scoped trust-promote (safe classes only)."""
    appr = approval_engine.request_approval(
        task_id="rt-browser", action_type="browser_click",
        title="Approve browser action: click", summary="click at example.com",
        reason="action requires approval", risk_level="high",
        destination="https://example.com/page",
        proposed_payload={"domain": "example.com", "action_type": "click",
                          "url": "https://example.com/page"})
    body = client.get("/api/v3/autonomy/pending_approvals", headers=DEV).json()
    row = next(x for x in body["approvals"] if x["id"] == appr.id)
    assert row["payload"]["action_class"] == "click"
    assert row["payload"]["domain"] == "example.com"


def test_native_shape_non_browser_has_null_class(client):
    appr = _mk("rt-nonbrowser")
    body = client.get("/api/v3/autonomy/pending_approvals", headers=DEV).json()
    row = next(x for x in body["approvals"] if x["id"] == appr.id)
    assert row["payload"]["action_class"] is None
