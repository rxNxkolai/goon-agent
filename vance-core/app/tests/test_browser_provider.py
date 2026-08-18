"""Browser-provider contract scaffold tests — disabled-by-default, safe gates."""

from __future__ import annotations

from app.services.browser_provider import (BROWSER_PROVIDERS, BrowserProvider,
                                           BrowserProviderRegistry,
                                           BrowserSafetyEnvelope,
                                           DisabledBrowserProvider)


def test_default_provider_is_disabled():
    reg = BrowserProviderRegistry()
    assert reg.active().name() == "disabled"
    assert reg.active().is_available() is False
    st = reg.status()
    assert st["active"] == "disabled"
    assert st["execution_wired"] is False  # honest — no execution yet


def test_singleton_default_disabled():
    assert BROWSER_PROVIDERS.active().is_available() is False


def test_safety_envelope_defaults_are_conservative():
    env = BrowserSafetyEnvelope()
    assert env.domain_allowlist == ()              # nothing allowed by default
    assert env.telemetry_enabled is False
    assert env.block_credential_fields is True
    for risky in ("form_submit", "login", "purchase", "checkout", "download"):
        assert env.action_requires_approval(risky) is True
    assert env.action_requires_approval("navigate") is False


def test_domain_allowlist_matching():
    env = BrowserSafetyEnvelope(domain_allowlist=("example.com", "wikipedia.org"))
    assert env.domain_allowed("example.com") is True
    assert env.domain_allowed("en.wikipedia.org") is True   # subdomain
    assert env.domain_allowed("evil.com") is False
    assert env.domain_allowed("notexample.com") is False     # not a suffix match


def test_register_and_activate_custom_provider():
    class _Fake(BrowserProvider):
        def name(self):
            return "fake"

        def display_name(self):
            return "Fake"

        def is_available(self):
            return True

        def safety_envelope(self):
            return BrowserSafetyEnvelope(domain_allowlist=("example.com",))

    reg = BrowserProviderRegistry()
    reg.register(_Fake())
    assert reg.set_active("fake") is True
    assert reg.active().name() == "fake"
    assert reg.active().is_available() is True
    st = reg.status()
    assert "fake" in st["registered"]
    assert st["active_provider"]["safety"]["domain_allowlist_count"] == 1


def test_set_active_unknown_returns_false():
    reg = BrowserProviderRegistry()
    assert reg.set_active("nope") is False
    assert reg.active().name() == "disabled"


def test_disabled_provider_status_shape():
    p = DisabledBrowserProvider()
    s = p.status()
    assert s["name"] == "disabled"
    assert s["available"] is False
    assert "approval_required_actions" in s["safety"]
