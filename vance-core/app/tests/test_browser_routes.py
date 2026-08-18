"""POST /api/v3/browser/run endpoint tests — auth + gates + receipt."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

_HDR = {"Authorization": "Bearer dev-token"}


def test_run_requires_auth(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run", json={"goal": "read", "url": "https://example.com"})
    assert r.status_code == 401


def test_disabled_provider_refuses(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.delenv("VANCE_BROWSER_PROVIDER", raising=False)
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "read", "url": "https://example.com"}, headers=_HDR)
    assert r.status_code == 200
    body = r.json()
    assert body["result"]["executed"] is False
    assert body["result"]["reason"] == "browser_provider_disabled"
    assert body["task_id"].startswith("task_")


def test_enabled_allowed_domain_execution_not_wired(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "example.com")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "read the homepage", "url": "https://example.com"},
                    headers=_HDR)
    assert r.status_code == 200
    res = r.json()["result"]
    assert res["executed"] is False
    assert res["status"] == "execution_not_wired"  # honest, gate passed


def test_enabled_payment_blocked(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "shop.example.com")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "buy and checkout now", "url": "https://shop.example.com/cart"},
                    headers=_HDR)
    res = r.json()["result"]
    assert res["executed"] is False
    assert res["reason"] in ("payment_blocked", "approval_required")


def test_enabled_approval_required_routes_through_engine(monkeypatch):
    # P2: an approval-gated goal must be handed to the approval_engine (a
    # tracked, resolvable pending approval) — not dead-ended as a refusal.
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "example.com")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "log in with my password",
                          "url": "https://example.com/account"},
                    headers=_HDR)
    assert r.status_code == 200
    res = r.json()["result"]
    assert res["executed"] is False
    assert res["status"] == "needs_approval"
    assert res["reason"] == "approval_required"
    assert res["approval_id"].startswith("appr_")
    # The handoff produced a real pending approval resolvable via the engine.
    pend = client.get("/api/v3/approvals/pending", headers=_HDR)
    assert pend.status_code == 200
    pending = pend.json()["approvals"]
    appr = next((a for a in pending if a["id"] == res["approval_id"]), None)
    assert appr is not None
    # Approval must carry goal, url/domain, action type, risk reason, action.
    assert appr["action_type"] == "browser_login"
    assert appr["destination"] == "https://example.com/account"
    payload = appr["proposed_payload"]
    assert payload["goal"] == "log in with my password"
    assert payload["url"] == "https://example.com/account"
    assert payload["action_type"] == "login"
    assert payload["domain"] == "example.com"
    assert payload.get("proposed_action")
    assert payload.get("risk_reason")


def test_payment_hard_blocked_by_default_never_approval(monkeypatch):
    # Payment/checkout stays a hard refusal by default — NOT routed to approval.
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "stripe.com")
    monkeypatch.delenv("VANCE_BROWSER_PAYMENT_POLICY", raising=False)
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "complete the order",
                          "url": "https://checkout.stripe.com/pay"}, headers=_HDR)
    res = r.json()["result"]
    assert res["executed"] is False
    assert res["status"] == "refused"
    assert res["reason"] == "payment_blocked"
    assert "approval_id" not in res


def test_payment_policy_approve_routes_through_engine(monkeypatch):
    # Only an EXPLICIT payment policy routes payment to human approval (still
    # never auto-approved, still no spawn).
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "stripe.com")
    monkeypatch.setenv("VANCE_BROWSER_PAYMENT_POLICY", "approve")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "complete the order",
                          "url": "https://checkout.stripe.com/pay"}, headers=_HDR)
    res = r.json()["result"]
    assert res["executed"] is False
    assert res["status"] == "needs_approval"
    assert res["reason"] == "approval_required"
    assert res["approval_id"].startswith("appr_")


def test_browser_task_creates_receipt(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "example.com")
    client = TestClient(app)
    r = client.post("/api/v3/browser/run",
                    json={"goal": "read", "url": "https://example.com"}, headers=_HDR)
    tid = r.json()["task_id"]
    rec = client.get(f"/api/v3/tasks/{tid}/receipt")
    assert rec.status_code == 200
    receipt = rec.json()["receipt"]
    assert receipt["task_id"] == tid
    assert receipt["request"]["goal"].startswith("[browser]")


def test_status_endpoint(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    monkeypatch.delenv("VANCE_BROWSER_PROVIDER", raising=False)
    client = TestClient(app)
    r = client.get("/api/v3/browser/status", headers=_HDR)
    assert r.status_code == 200
    assert r.json()["active"] in ("disabled", "browser-use-mcp")
