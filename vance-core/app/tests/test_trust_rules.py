"""Scoped trust rules — auto-proceed in-scope; everything else still asks;
payment/login/credentials are NEVER rule-able.
"""

from __future__ import annotations

import pytest

from app.services.browser_use_provider import BrowserUseMCPProvider
from app.services.trust_rules import TrustRuleStore

PROV = BrowserUseMCPProvider()


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("VANCE_BROWSER_PROVIDER", "browser-use-mcp")
    monkeypatch.setenv("VANCE_BROWSER_ALLOWED_DOMAINS", "example.com,wikipedia.org")
    # isolate the global store per test (provider + tests read it at call time)
    monkeypatch.setattr("app.services.trust_rules.TRUST_RULES", TrustRuleStore())
    yield


def _store():
    from app.services import trust_rules
    return trust_rules.TRUST_RULES


# ── store rules ──────────────────────────────────────────────────────────────

def test_safe_class_is_ruleable():
    s = _store()
    r = s.add("example.com", "click")
    assert r is not None and r.action_class == "click"
    assert s.matches("example.com", "click") is not None


def test_payment_and_login_never_ruleable():
    s = _store()
    for cls in ("payment", "checkout", "purchase", "login", "credential", "download"):
        assert s.add("example.com", cls) is None
        assert s.matches("example.com", cls) is None


def test_scope_is_exact_domain_and_class():
    s = _store()
    s.add("example.com", "click")
    assert s.matches("example.com", "click") is not None
    assert s.matches("other.com", "click") is None      # wrong domain
    assert s.matches("example.com", "type") is None      # wrong class


def test_max_uses_expires_rule():
    s = _store()
    s.add("example.com", "click", max_uses=1)
    assert s.matches("example.com", "click", consume=True) is not None
    assert s.matches("example.com", "click") is None     # used up


# ── preflight integration ────────────────────────────────────────────────────

def test_trusted_click_auto_proceeds(monkeypatch):
    _store().add("example.com", "click")
    pre = PROV.preflight(goal="click it", url="https://example.com", action="click")
    assert pre.allowed is True and pre.requires_approval is False
    assert pre.reason == "trusted_by_rule"


def test_untrusted_click_still_requires_approval():
    # no rule for this domain → still asks
    pre = PROV.preflight(goal="click it", url="https://wikipedia.org", action="click")
    assert pre.allowed is False and pre.requires_approval is True


def test_trust_rule_cannot_bypass_payment(monkeypatch):
    # even with a (non-creatable) intent, payment target is hard-blocked first
    _store().add("example.com", "click")  # unrelated rule
    pre = PROV.preflight(goal="buy now", url="https://checkout.stripe.com/pay", action="click")
    assert pre.allowed is False and pre.requires_approval is False
    assert pre.reason == "payment_blocked"


# ── endpoints ────────────────────────────────────────────────────────────────

def test_create_and_list_and_revoke_rule(client):
    DEV = {"Authorization": "Bearer dev-token"}
    r = client.post("/api/v3/trust/rules", json={"domain": "example.com", "action_class": "click"}, headers=DEV)
    assert r.status_code == 200
    rid = r.json()["rule"]["id"]
    assert any(x["id"] == rid for x in client.get("/api/v3/trust/rules", headers=DEV).json()["rules"])
    assert client.delete(f"/api/v3/trust/rules/{rid}", headers=DEV).status_code == 200


def test_create_payment_rule_refused(client):
    DEV = {"Authorization": "Bearer dev-token"}
    r = client.post("/api/v3/trust/rules", json={"domain": "shop.com", "action_class": "payment"}, headers=DEV)
    assert r.status_code == 400 and r.json()["detail"] == "not_ruleable"


def test_diagnostics_include_trust_rules(client):
    rt = client.get("/api/v3/diagnostics", headers={"Authorization": "Bearer dev-token"}).json()["runtime"]
    assert "payment" in rt["trust_rules"]["never_ruleable"]
