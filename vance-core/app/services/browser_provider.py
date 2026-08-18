"""Vance-native browser-provider CONTRACT (scaffold — no execution).

This is the integration seam for browser automation. Vance does NOT ship a
browser runtime here: it defines a provider protocol + safety envelope + a
default DISABLED provider, so a real backend (e.g. browser-use mounted as an
OpenClaw MCP child) can later register behind this contract without changing
any runtime path today.

Design adapted (idea, not code) from Hermes' `BrowserProvider` ABC and OpenClaw's
plugin model, but kept Vance-native and safety-first:
  * default provider is DISABLED (is_available()=False) — zero behavior change.
  * every provider declares a `BrowserSafetyEnvelope`: domain allowlist,
    approval-required action classes (forms/login/purchase/download), telemetry
    off, screenshot/logging, receipts/timeline integration points.
  * Vance's risk_engine + payment_guard remain authoritative ON TOP of any
    provider — a provider can never widen what Vance permits.

Nothing here spawns a browser, imports browser-use, or adds a dependency.
"""

from __future__ import annotations

import abc
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit


def normalize_host(value: str) -> str:
    """Extract + normalize the REAL host from a URL or bare host string.

    Returns a lowercase, punycode (IDNA/ascii) host with NO scheme, userinfo,
    port, or trailing FQDN dot. Returns "" when no valid host can be parsed —
    callers MUST treat "" as deny. Hardened against deceptive inputs:
      * userinfo spoof (`https://example.com@evil.com` → real host `evil.com`)
      * port / scheme noise (`example.com:8443` → `example.com`)
      * trailing-dot FQDN (`example.com.` → `example.com`)
      * IDN homoglyphs (Cyrillic look-alikes → distinct `xn--…` punycode)
      * embedded whitespace / control chars → denied
    """
    s = (value or "").strip()
    if not s:
        return ""
    # Control chars or whitespace embedded anywhere → treat as deceptive.
    if any(ord(c) < 0x20 or c == " " or c == "\t" for c in s):
        return ""
    # Give urlsplit a netloc even for a bare host or "host/path".
    if "://" not in s:
        s = "//" + s
    try:
        host = urlsplit(s).hostname or ""   # strips scheme/userinfo/port, lowers
    except ValueError:
        return ""
    host = host.strip().rstrip(".").lower()
    if not host or "@" in host or " " in host or ".." in host:
        return ""
    # Punycode-normalize any non-ascii (homoglyph) labels so they can never
    # collide with an ascii allowlist entry.
    try:
        host.encode("ascii")
    except UnicodeEncodeError:
        try:
            host = host.encode("idna").decode("ascii").lower()
        except Exception:  # noqa: BLE001 — un-encodable / deceptive → deny
            return ""
    return host


@dataclass(frozen=True)
class BrowserSafetyEnvelope:
    """Declarative safety gates a provider MUST honor. Enforced by Vance, not
    trusted to the provider. Defaults are maximally conservative."""
    domain_allowlist: tuple[str, ...] = ()        # empty = nothing allowed
    approval_required_actions: tuple[str, ...] = (
        "form_submit", "login", "purchase", "checkout", "download", "file_upload",
    )
    telemetry_enabled: bool = False               # never phone home by default
    screenshots_enabled: bool = True              # capture for receipts/timeline
    log_actions: bool = True                      # every action → timeline/receipt
    max_session_seconds: int = 180
    block_credential_fields: bool = True          # never auto-type into password

    def domain_allowed(self, host: str) -> bool:
        """True only if the REAL (normalized) host equals an allowlist entry
        or is a dot-boundary subdomain of one. Suffix-spoofs like
        `example.com.evil.com` and `notexample.com` are rejected."""
        h = normalize_host(host)
        if not h:
            return False
        for d in self.domain_allowlist:
            nd = normalize_host(d)
            if nd and (h == nd or h.endswith("." + nd)):
                return True
        return False

    def action_requires_approval(self, action: str) -> bool:
        return action in self.approval_required_actions


class BrowserProvider(abc.ABC):
    """Pluggable browser backend. A registered provider services Vance browser
    tasks; the active one is selected by config. Vance wraps every call with
    its own risk/approval/receipt layer."""

    @abc.abstractmethod
    def name(self) -> str:
        """Stable short id (e.g. 'browser-use-mcp', 'openclaw-browser')."""

    @abc.abstractmethod
    def display_name(self) -> str:
        ...

    @abc.abstractmethod
    def is_available(self) -> bool:
        """True only when the backend is configured AND safe to call."""

    def safety_envelope(self) -> BrowserSafetyEnvelope:
        return BrowserSafetyEnvelope()

    def status(self) -> dict[str, Any]:
        env = self.safety_envelope()
        return {
            "name": self.name(),
            "display_name": self.display_name(),
            "available": self.is_available(),
            "safety": {
                "domain_allowlist_count": len(env.domain_allowlist),
                "approval_required_actions": list(env.approval_required_actions),
                "telemetry_enabled": env.telemetry_enabled,
                "block_credential_fields": env.block_credential_fields,
                "max_session_seconds": env.max_session_seconds,
            },
        }


class DisabledBrowserProvider(BrowserProvider):
    """The default. Browser automation is OFF until a real provider is
    explicitly registered + enabled. Guarantees zero runtime behavior change
    from this scaffold."""

    def name(self) -> str:
        return "disabled"

    def display_name(self) -> str:
        return "Browser automation disabled"

    def is_available(self) -> bool:
        return False


class BrowserProviderRegistry:
    def __init__(self) -> None:
        self._providers: dict[str, BrowserProvider] = {}
        self._active: str = "disabled"
        self.register(DisabledBrowserProvider())

    def register(self, provider: BrowserProvider) -> None:
        self._providers[provider.name()] = provider

    def set_active(self, name: str) -> bool:
        if name in self._providers:
            self._active = name
            return True
        return False

    def active(self) -> BrowserProvider:
        return self._providers.get(self._active) or DisabledBrowserProvider()

    def status(self) -> dict[str, Any]:
        active_status = self.active().status()
        return {
            "active": self._active,
            "registered": sorted(self._providers.keys()),
            "active_provider": active_status,
            # Reflect the active provider's real wiring (DisabledBrowserProvider
            # has none; BrowserUseMCPProvider reports its runner status).
            "execution_wired": bool(active_status.get("execution_wired", False)),
            "integration_target": "browser-use via OpenClaw MCP child",
        }


BROWSER_PROVIDERS = BrowserProviderRegistry()
