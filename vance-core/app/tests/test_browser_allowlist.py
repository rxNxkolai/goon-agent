"""Allowlist hardening tests — normalize_host + safe suffix matching.

Deny-by-default + reject deceptive domains (userinfo tricks, suffix spoofing,
port/scheme noise, IDN homoglyphs, trailing-dot FQDN). The host parser must
extract the REAL host and never be fooled into matching the allowlist on
look-alike or embedded strings.
"""

from __future__ import annotations

import pytest

from app.services.browser_provider import BrowserSafetyEnvelope, normalize_host


@pytest.mark.parametrize("raw,expected", [
    ("https://example.com", "example.com"),
    ("https://EXAMPLE.COM/Path", "example.com"),
    ("https://example.com:8443/x", "example.com"),      # port stripped
    ("https://example.com./", "example.com"),           # trailing FQDN dot
    ("example.com", "example.com"),                     # bare host
    ("example.com/some/path", "example.com"),
    ("https://user:pw@example.com/x", "example.com"),   # userinfo stripped
    ("https://example.com@evil.com/", "evil.com"),      # REAL host is evil.com
    ("https://evil.com@example.com/", "example.com"),   # REAL host is example.com
    ("", ""),
    ("   ", ""),
    ("https://exa mple.com", ""),                       # embedded space → deny
])
def test_normalize_host_cases(raw, expected):
    assert normalize_host(raw) == expected


def test_normalize_host_idn_homoglyph_is_punycoded():
    # Cyrillic 'а' (U+0430) look-alike must NOT normalize to ascii example.com.
    out = normalize_host("https://exаmple.com")
    assert out != "example.com"
    assert out == "" or out.startswith("xn--")


def _env(*domains: str) -> BrowserSafetyEnvelope:
    return BrowserSafetyEnvelope(domain_allowlist=tuple(domains))


@pytest.mark.parametrize("url", [
    "https://example.com",
    "https://www.example.com/page",            # subdomain allowed
    "https://EXAMPLE.com:443/x",
    "https://example.com./",
    "https://evil.com@example.com/",           # real host allowed
])
def test_domain_allowed_true(url):
    assert _env("example.com").domain_allowed(url) is True


@pytest.mark.parametrize("url", [
    "https://example.com.evil.com/",           # suffix-spoof
    "https://notexample.com",                  # no dot boundary
    "https://example.com@evil.com/",           # real host is evil.com
    "https://evil.com/?ref=example.com",       # only in query
    "https://exаmple.com",                # homoglyph
    "",
])
def test_domain_allowed_false(url):
    assert _env("example.com").domain_allowed(url) is False


def test_empty_allowlist_denies_everything():
    assert _env().domain_allowed("https://example.com") is False
