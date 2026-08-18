"""Browser-use deterministic read-only actions + mode-based approval policy.

New read-only actions (scroll/extract_content/get_html/go_back/list_tabs) run
WITHOUT approval but still respect the domain allow-list + payment hard-block.
click/type stay approval-gated. Approval policy varies by VanceMode; payment is
ALWAYS hard-gated regardless of the approval set.
"""

from __future__ import annotations

import pytest

from app import config
from app.services.browser_use_provider import BrowserUseMCPProvider

ALLOW = "example.com,wikipedia.org"
PROV = BrowserUseMCPProvider()


@pytest.fixture(autouse=True)
def _browser_env(monkeypatch):
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", ALLOW)
    yield


@pytest.mark.parametrize("action", ["scroll", "extract_content", "get_html", "go_back", "list_tabs"])
def test_readonly_actions_allowed_without_approval(action):
    pre = PROV.preflight(goal="read the page", url="https://example.com", action=action)
    assert pre.allowed is True and pre.requires_approval is False


def test_interaction_actions_require_approval():
    for action in ("click", "type"):
        pre = PROV.preflight(goal="do it", url="https://example.com", action=action)
        assert pre.allowed is False and pre.requires_approval is True
        assert pre.reason == "approval_required"


def test_readonly_action_on_payment_target_still_hard_blocked():
    # A read-only action never bypasses the payment hard-block.
    pre = PROV.preflight(goal="read", url="https://checkout.stripe.com/pay", action="extract_content")
    assert pre.allowed is False and pre.requires_approval is False
    assert pre.reason == "payment_blocked"


def test_readonly_action_off_allowlist_refused():
    pre = PROV.preflight(goal="read", url="https://evil.example.net", action="scroll")
    assert pre.allowed is False and pre.reason == "domain_not_allowed"


# ── approval policy by mode ──────────────────────────────────────────────────

def test_simple_mode_forces_full_approval_set(monkeypatch):
    monkeypatch.setenv("VANCE_MODE", "simple")
    # Even if a class toggle is set falsey, Simple mode ignores it (safest).
    monkeypatch.setenv("VANCE_BROWSER_REQUIRE_APPROVAL_FOR_CLICK", "0")
    actions = config.browser_approval_actions()
    assert {"click", "type", "login", "form_submit", "download",
            "file_upload", "purchase", "checkout"} <= actions


def test_dev_mode_honors_class_toggle(monkeypatch):
    monkeypatch.setenv("VANCE_MODE", "dev")
    monkeypatch.setenv("VANCE_BROWSER_REQUIRE_APPROVAL_FOR_CLICK", "0")
    actions = config.browser_approval_actions()
    assert "click" not in actions          # dev can auto-run click
    assert "type" in actions               # default-on still applies


def test_power_user_unsafe_only_in_your_own(monkeypatch):
    monkeypatch.setenv("VANCE_BROWSER_POWER_USER_UNSAFE", "1")
    monkeypatch.setenv("VANCE_MODE", "dev")
    assert config.browser_power_user_unsafe_allowed() is False   # ignored in dev
    monkeypatch.setenv("VANCE_MODE", "your_own")
    assert config.browser_power_user_unsafe_allowed() is True


def test_approval_policy_payment_always_hard_blocked(monkeypatch):
    for mode in ("simple", "dev", "your_own"):
        monkeypatch.setenv("VANCE_MODE", mode)
        pol = config.browser_approval_policy()
        assert pol["payment_hard_blocked"] is True
        assert pol["mode"] == mode
        assert "scroll" in pol["read_only_auto"]


def test_diagnostics_include_browser_approval_policy(client):
    rt = client.get("/api/v3/diagnostics", headers={"Authorization": "Bearer dev-token"}).json()["runtime"]
    assert rt["browser_approval_policy"]["payment_hard_blocked"] is True


# ── session/tab management (deterministic, no approval, no navigation) ────────

@pytest.mark.parametrize("action",
                         ["switch_tab", "close_tab", "list_sessions",
                          "close_session", "close_all"])
def test_session_mgmt_allowed_without_approval_or_url(action):
    # Acts on Vance's own automation browser — no navigation target, so no
    # domain check; never approval-gated.
    pre = PROV.preflight(goal="", url="", action=action)
    assert pre.allowed is True and pre.requires_approval is False
    assert pre.reason == "ok_session_mgmt" and pre.action_class == action


def test_session_mgmt_never_bypasses_payment():
    # Defense-in-depth: even a session action with a payment-smelling URL is
    # hard-blocked, never silently allowed.
    pre = PROV.preflight(goal="", url="https://checkout.stripe.com/pay",
                         action="close_all")
    assert pre.allowed is False and pre.reason == "payment_blocked"


def test_session_mgmt_in_policy_view(monkeypatch):
    monkeypatch.setenv("VANCE_MODE", "simple")
    pol = config.browser_approval_policy()
    assert "close_session" in pol["session_mgmt_auto"]
    assert "switch_tab" in pol["session_mgmt_auto"]
