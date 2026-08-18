"""browser-use provider safety-gate tests — deny-by-default, honest status.

No real browser is launched. These assert the REAL safety preflight + honest
execution_wired=False behavior.
"""

from __future__ import annotations

from app.services.browser_use_provider import (EXECUTION_WIRED,
                                               BrowserUseMCPProvider,
                                               classify_action)


def _enable(monkeypatch, *, domains="example.com,wikipedia.org"):
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", domains)
    monkeypatch.setenv("VANCE_BROWSER_TELEMETRY_DISABLED", "1")


def test_execution_wired_constant():
    # The stdio MCP runner is wired; real execution still requires the
    # explicit confirmation flag + uvx + allowlist (see execution_enabled).
    assert EXECUTION_WIRED is True


def test_disabled_by_default(monkeypatch):
    monkeypatch.delenv("VANCE_BROWSER_PROVIDER", raising=False)
    p = BrowserUseMCPProvider()
    assert p.is_available() is False
    pre = p.preflight(goal="read page", url="https://example.com")
    assert pre.allowed is False
    assert pre.reason == "provider_disabled"


def test_empty_allowlist_blocks(monkeypatch):
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "")
    p = BrowserUseMCPProvider()
    assert p.is_available() is False  # no allowlist → not available
    pre = p.preflight(goal="read", url="https://example.com")
    assert pre.allowed is False and pre.reason == "empty_allowlist"


def test_disallowed_domain_blocks(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="read the page", url="https://evil.com/x")
    assert pre.allowed is False and pre.reason == "domain_not_allowed"


def test_allowed_domain_navigation_ok(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="read the article", url="https://en.wikipedia.org/wiki/Test")
    assert pre.allowed is True and pre.reason == "ok"


def test_payment_domain_hard_blocked(monkeypatch):
    _enable(monkeypatch, domains="stripe.com")  # even if allowlisted!
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="complete the order", url="https://checkout.stripe.com/pay")
    assert pre.allowed is False and pre.reason == "payment_blocked"


def test_purchase_goal_requires_approval(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="buy the blue widget", url="https://example.com/shop")
    assert pre.allowed is False and pre.requires_approval is True
    assert pre.reason == "approval_required" and pre.action_class == "purchase"


def test_login_goal_requires_approval(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    pre = p.preflight(goal="log in with my password", url="https://example.com/account")
    assert pre.requires_approval is True and pre.action_class == "login"


def test_run_task_passes_gate_but_execution_not_wired(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read the homepage", url="https://example.com")
    assert r["executed"] is False
    assert r["status"] == "execution_not_wired"  # honest, not fake success
    assert any(a.get("step") == "preflight" and a.get("allowed") for a in r["actions"])


def test_run_task_refuses_disallowed(monkeypatch):
    _enable(monkeypatch)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read", url="https://evil.com")
    assert r["executed"] is False and r["status"] == "refused"
    assert r["reason"] == "domain_not_allowed"


def test_run_task_payment_refused(monkeypatch):
    _enable(monkeypatch, domains="shop.example.com")
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="checkout and pay now", url="https://shop.example.com/cart")
    assert r["executed"] is False
    assert r["status"] in ("refused", "needs_approval")
    assert r["reason"] in ("payment_blocked", "approval_required")


def test_classify_action_respects_gate_set():
    # If 'purchase' isn't in the approval set, a buy goal isn't classified.
    assert classify_action("buy it", approval_actions={"login"}) is None
    assert classify_action("buy it", approval_actions={"purchase"}) == "purchase"


def test_safety_envelope_telemetry_off_by_default(monkeypatch):
    _enable(monkeypatch)
    env = BrowserUseMCPProvider().safety_envelope()
    assert env.telemetry_enabled is False
    assert env.block_credential_fields is True
    assert "example.com" in env.domain_allowlist


def test_status_reports_execution_wired(monkeypatch):
    _enable(monkeypatch)
    s = BrowserUseMCPProvider().status()
    assert s["name"] == "browser-use-mcp"
    assert s["execution_wired"] is True   # runner wired
    assert s["launch"] == "uvx browser-use[cli] --mcp"


def test_run_task_not_confirmed_is_execution_not_wired(monkeypatch):
    _enable(monkeypatch)
    monkeypatch.delenv("VANCE_BROWSER_EXECUTION_CONFIRMED", raising=False)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read the homepage", url="https://example.com")
    assert r["executed"] is False
    assert r["status"] == "execution_not_wired"
    assert r["reason"] == "execution_not_confirmed"


def test_run_task_confirmed_invokes_runner_mocked(monkeypatch):
    _enable(monkeypatch)
    monkeypatch.setenv("VANCE_BROWSER_EXECUTION_CONFIRMED", "1")

    called = {}

    def _fake_smoke(url, *, allowed_domains, timeout_s, telemetry_disabled=True,
                    **_kw):
        called["url"] = url
        called["allowed_domains"] = allowed_domains
        called["telemetry_disabled"] = telemetry_disabled
        return {"status": "executed", "executed": True, "duration_s": 1.2,
                "page_state_preview": "Example Domain",
                "actions": [{"step": "navigate", "target": url, "ok": True}]}

    monkeypatch.setattr("app.services.browser_mcp_runner.run_smoke", _fake_smoke)
    # uvx may be absent in CI — force availability for this unit test.
    monkeypatch.setattr(BrowserUseMCPProvider, "uvx_present", lambda self: True)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read the homepage", url="https://example.com")
    assert r["executed"] is True and r["status"] == "executed"
    assert r["page_state_preview"] == "Example Domain"
    assert called["url"] == "https://example.com"
    assert called["allowed_domains"] == ["example.com", "wikipedia.org"]
    assert called["telemetry_disabled"] is True       # telemetry off passed down


def test_run_task_confirmed_but_disallowed_never_spawns(monkeypatch):
    _enable(monkeypatch)
    monkeypatch.setenv("VANCE_BROWSER_EXECUTION_CONFIRMED", "1")
    spawned = {"hit": False}

    def _boom(*a, **k):
        spawned["hit"] = True
        return {"status": "executed", "executed": True, "actions": []}

    monkeypatch.setattr("app.services.browser_mcp_runner.run_smoke", _boom)
    monkeypatch.setattr(BrowserUseMCPProvider, "uvx_present", lambda self: True)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read", url="https://evil.com")
    assert r["executed"] is False and r["reason"] == "domain_not_allowed"
    assert spawned["hit"] is False  # refused BEFORE any child spawn


def test_run_task_confirmed_payment_never_spawns(monkeypatch):
    _enable(monkeypatch, domains="shop.example.com")
    monkeypatch.setenv("VANCE_BROWSER_EXECUTION_CONFIRMED", "1")
    spawned = {"hit": False}

    def _boom(*a, **k):
        spawned["hit"] = True
        return {"executed": True}

    monkeypatch.setattr("app.services.browser_mcp_runner.run_smoke", _boom)
    monkeypatch.setattr(BrowserUseMCPProvider, "uvx_present", lambda self: True)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="pay now at checkout", url="https://shop.example.com/cart")
    assert r["executed"] is False
    assert r["reason"] in ("payment_blocked", "approval_required")
    assert spawned["hit"] is False  # blocked BEFORE spawn


def test_run_task_runner_timeout_is_honest(monkeypatch):
    _enable(monkeypatch)
    monkeypatch.setenv("VANCE_BROWSER_EXECUTION_CONFIRMED", "1")

    def _timeout(*a, **k):
        return {"status": "timeout", "executed": False,
                "reason": "browser_smoke_timeout", "actions": []}

    monkeypatch.setattr("app.services.browser_mcp_runner.run_smoke", _timeout)
    monkeypatch.setattr(BrowserUseMCPProvider, "uvx_present", lambda self: True)
    p = BrowserUseMCPProvider()
    r = p.run_task(goal="read", url="https://example.com")
    assert r["executed"] is False and r["status"] == "timeout"
