"""Browser click/type/screenshot + approval-gating tests.

No live browser is launched. These assert the gating logic: click/type are
approval-required, screenshot is read-only/allowed, payment is never bypassable,
an `approved` action clears ONLY the action gate, and the proceed route enforces
that the approval was actually granted.
"""

from __future__ import annotations

from app.services.browser_use_provider import (BrowserUseMCPProvider,
                                               classify_action)

DEV = {"Authorization": "Bearer dev-token"}


def _enable(monkeypatch, *, domains="example.com,wikipedia.org"):
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", domains)
    monkeypatch.setenv("VANCE_BROWSER_TELEMETRY_DISABLED", "1")


def test_classify_action_recognizes_click_and_type():
    actions = {"click", "type", "login"}
    assert classify_action("click the blue button", approval_actions=actions) == "click"
    assert classify_action("type your email address", approval_actions=actions) == "type"
    # screenshot is not a gated class
    assert classify_action("take a screenshot", approval_actions=actions) is None


def test_preflight_gates_click_and_type_allows_screenshot(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    click = p.preflight(goal="press it", url="https://example.com", action="click")
    assert click.requires_approval is True and click.action_class == "click"
    typ = p.preflight(goal="x", url="https://example.com", action="type")
    assert typ.requires_approval is True and typ.action_class == "type"
    shot = p.preflight(goal="capture", url="https://example.com", action="screenshot")
    assert shot.allowed is True and shot.requires_approval is False


def test_payment_target_blocks_even_for_click(monkeypatch):
    _enable(monkeypatch, domains="example.com,checkout.stripe.com")
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="buy now", url="https://checkout.stripe.com/pay", action="click")
    assert pre.allowed is False and pre.requires_approval is False
    assert pre.reason == "payment_blocked"


def test_approved_bypasses_action_gate_only(monkeypatch):
    _enable(monkeypatch)
    # execution stays unconfirmed → run_task reaches the execute stage and
    # reports execution_not_wired, which PROVES the action gate was bypassed
    # (an un-approved click returns needs_approval instead).
    p = BrowserUseMCPProvider()
    blocked = p.run_task(goal="press", url="https://example.com", action="click")
    assert blocked["status"] == "needs_approval"
    bypassed = p.run_task(goal="press", url="https://example.com", action="click",
                          approved=True)
    assert bypassed["status"] == "execution_not_wired"  # gate cleared, exec off


def test_approved_does_not_bypass_payment(monkeypatch):
    _enable(monkeypatch, domains="example.com,checkout.stripe.com")
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="buy", url="https://checkout.stripe.com/pay",
                   action="click", approved=True)
    assert r["status"] == "refused" and r["reason"] == "payment_blocked"


# --- proceed route guards ----------------------------------------------------

def test_proceed_requires_existing_granted_approval(client):
    # unknown approval → 404
    assert client.post("/api/v3/browser/proceed/nope", headers=DEV).status_code == 404

    # a PENDING (not yet approved) approval → 409, never executes
    from app.services import approval_engine
    appr = approval_engine.request_approval(
        task_id="t-x", action_type="browser_click", title="click",
        summary="s", reason="r", risk_level="high",
        proposed_payload={"goal": "g", "url": "https://example.com",
                          "action": "click"})
    r = client.post(f"/api/v3/browser/proceed/{appr.id}", headers=DEV)
    assert r.status_code == 409
    assert "not granted" in r.json()["detail"]
    approval_engine.resolve(appr.id, "deny")  # cleanup


def test_proceed_unauth_rejected(client):
    assert client.post("/api/v3/browser/proceed/x").status_code in (401, 403)
