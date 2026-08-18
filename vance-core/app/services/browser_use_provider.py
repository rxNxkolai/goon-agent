"""browser-use provider — gated, config-driven, safety-first.

Integration shape: **OpenClaw/MCP child** via `uvx browser-use[cli] --mcp`
(process-isolated; NOT imported in-process; NOT vendored). This module
implements the REAL Vance safety layer that sits in front of any browser
execution:
  * deny-by-default domain allowlist (empty allowlist → refuse navigation)
  * payment/checkout domain hard-block (independent of the allowlist)
  * approval-required action classes (form/login/purchase/checkout/download/
    upload), gated by config
  * telemetry forced off in the child env
  * structured action/refusal log + receipt fields

Honest execution status: actually driving the MCP child requires a stdio MCP
client + a heavy first-run install (browser-use + Chromium). That client is
NOT wired in this sprint, so `execution_wired=False` and `run_task` NEVER
returns a fake success — it returns a structured `execution_not_wired` outcome
*after* passing the full real safety preflight. Flip `execution_wired` only
when the MCP client lands.
"""

from __future__ import annotations

import shutil
from dataclasses import dataclass
from typing import Any

from app.services.browser_provider import (BrowserProvider, BrowserSafetyEnvelope,
                                           normalize_host)

# Hosts that are payment/checkout surfaces — hard-blocked regardless of the
# allowlist (a provider can never widen what Vance permits).
_PAYMENT_HOST_MARKERS = (
    "stripe.com", "paypal.com", "checkout.", "/checkout", "squareup.com",
    "braintreepayments.com", "buy.", "pay.", "billing.", "wallet.",
)
# Substrings that classify a requested action into a gated class.
_ACTION_KEYWORDS = {
    "purchase": ("buy", "purchase", "order", "add to cart", "place order"),
    "checkout": ("checkout", "pay now", "complete purchase"),
    "login": ("log in", "login", "sign in", "signin", "password", "authenticate"),
    "form_submit": ("submit", "submit form", "send form"),
    "download": ("download",),
    "file_upload": ("upload", "attach file"),
    "click": ("click", "press the", "tap "),
    "type": ("type ", "fill in", "enter text", "enter your", "input "),
}

# Browser actions Vance can perform.
#  * READ-ONLY (no approval; still allowlist + payment gated): navigate,
#    screenshot, scroll, extract_content, get_html, go_back, list_tabs. These do
#    not mutate page state. Page content is treated as UNTRUSTED by the caller.
#  * SESSION/TAB MGMT (no approval; no navigation → no domain check): switch_tab,
#    close_tab, list_sessions, close_session, close_all. These manage Vance's OWN
#    ephemeral automation browser (not the user's personal browser); reversible
#    (a new session spawns on the next task). Only ever triggered by an EXPLICIT
#    `action` — never inferred from goal text — so fuzzy text can't close things.
#  * INTERACTION (approval-gated): click, type.
_SAFE_ACTIONS = {"navigate", "screenshot", "scroll", "extract_content",
                 "get_html", "go_back", "list_tabs"}
_SESSION_MGMT_ACTIONS = {"switch_tab", "close_tab", "list_sessions",
                         "close_session", "close_all"}
_INTERACTION_ACTIONS = {"click", "type"}

EXECUTION_WIRED = True  # stdio MCP runner is wired (browser_mcp_runner). Real
# execution still requires VANCE_BROWSER_EXECUTION_CONFIRMED=1 + uvx + allowlist.


@dataclass
class PreflightResult:
    allowed: bool                 # may proceed without approval
    requires_approval: bool       # blocked pending explicit approval
    reason: str                   # closed-ish code: ok|provider_disabled|...
    action_class: str | None = None
    detail: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {"allowed": self.allowed, "requires_approval": self.requires_approval,
                "reason": self.reason, "action_class": self.action_class,
                "detail": self.detail}


def _host_of(url: str) -> str:
    """Normalized REAL host (scheme/userinfo/port/IDN-safe). "" if unparseable
    — preflight then refuses (deny-by-default)."""
    return normalize_host(url)


def _is_payment_target(url: str, goal: str) -> bool:
    """Payment/checkout detection. Checks the normalized host against host
    markers AND the raw url+goal blob against path/intent markers, so neither a
    spoofed host nor an explicit purchase intent can slip past."""
    host = normalize_host(url)
    if host and any(m in host for m in _PAYMENT_HOST_MARKERS):
        return True
    blob = f"{url} {goal}".lower()
    return any(m in blob for m in _PAYMENT_HOST_MARKERS)


def _trusted(host: str, action_class: str) -> bool:
    """Whether a scoped trust rule auto-allows (host, action_class). NEVER true
    for payment/login/credential/destructive classes (deny-by-default). Consumes
    a use on match (the action will auto-proceed)."""
    try:
        from app.services.trust_rules import TRUST_RULES
        return TRUST_RULES.matches(host, action_class, consume=True) is not None
    except Exception:  # noqa: BLE001
        return False


def classify_action(goal: str, *, approval_actions: set[str]) -> str | None:
    """Return the gated action class implied by the goal, or None. Only
    returns a class that is actually in the approval set."""
    g = (goal or "").lower()
    for action, kws in _ACTION_KEYWORDS.items():
        if action in approval_actions and any(k in g for k in kws):
            return action
    return None


class BrowserUseMCPProvider(BrowserProvider):
    def name(self) -> str:
        return "browser-use-mcp"

    def display_name(self) -> str:
        return "browser-use (OpenClaw MCP child)"

    def safety_envelope(self) -> BrowserSafetyEnvelope:
        from app.config import (browser_allowed_domains, browser_approval_actions,
                                browser_max_session_seconds,
                                browser_telemetry_disabled)
        return BrowserSafetyEnvelope(
            domain_allowlist=browser_allowed_domains(),
            approval_required_actions=tuple(sorted(browser_approval_actions())),
            telemetry_enabled=not browser_telemetry_disabled(),
            max_session_seconds=browser_max_session_seconds(),
            block_credential_fields=True,
        )

    def uvx_present(self) -> bool:
        return shutil.which("uvx") is not None

    def is_available(self) -> bool:
        """Available only when selected AND launchable AND an allowlist exists.
        (Availability ≠ execution wired — see EXECUTION_WIRED.)"""
        from app.config import browser_provider_name
        if browser_provider_name() != self.name():
            return False
        if not self.uvx_present():
            return False
        return len(self.safety_envelope().domain_allowlist) > 0

    def preflight(self, *, goal: str, url: str,
                  action: str = "navigate") -> PreflightResult:
        """Full real safety check. Order: provider enabled → allowlist present
        → payment hard-block → domain allowed → action-class approval.

        `action` is the explicit requested action (navigate|screenshot|click|
        type). An interaction action (click/type) is approval-gated regardless
        of the goal text; screenshot/navigate are read-only."""
        from app.config import browser_payment_policy, browser_provider_name
        env = self.safety_envelope()
        approval_set = set(env.approval_required_actions)
        if browser_provider_name() != self.name():
            return PreflightResult(False, False, "provider_disabled")
        if not env.domain_allowlist:
            return PreflightResult(False, False, "empty_allowlist",
                                   detail="no VANCE_BROWSER_ALLOWED_DOMAINS set")
        # Session/tab management acts on Vance's OWN automation browser, not on a
        # navigation target — no domain check, no approval. Deterministic + safe
        # + reversible. (Payment is still hard-blocked below if a URL smells of
        # checkout, as a defense-in-depth no-op.)
        if action in _SESSION_MGMT_ACTIONS and not _is_payment_target(url, goal):
            return PreflightResult(True, False, "ok_session_mgmt", action,
                                   detail=f"deterministic session/tab action '{action}'")
        if _is_payment_target(url, goal):
            # Hard-blocked by default. Only an EXPLICIT payment policy routes it
            # through human approval — never auto-approved, never auto-spawned.
            if browser_payment_policy() != "approve":
                return PreflightResult(False, False, "payment_blocked", "checkout",
                                       detail="payment/checkout target hard-blocked")
            return PreflightResult(False, True, "approval_required", "checkout",
                                   detail="payment/checkout requires explicit "
                                          "approval (VANCE_BROWSER_PAYMENT_POLICY=approve)")
        host = _host_of(url)
        if not env.domain_allowed(host):
            return PreflightResult(False, False, "domain_not_allowed",
                                   detail=f"host '{host}' not in allowlist")
        # Explicit interaction action → gated if its class requires approval,
        # UNLESS a scoped trust rule covers (host, action). Payment was already
        # hard-blocked above, so a rule can never reach it.
        if action in _INTERACTION_ACTIONS and action in approval_set:
            if _trusted(host, action):
                return PreflightResult(True, False, "trusted_by_rule", action,
                                       detail=f"auto-proceed: trusted '{action}' on {host}")
            return PreflightResult(False, True, "approval_required", action,
                                   detail=f"browser action '{action}' requires approval")
        # Otherwise fall back to goal-keyword classification (form/login/etc.).
        klass = classify_action(goal, approval_actions=approval_set)
        if klass is not None:
            if _trusted(host, klass):
                return PreflightResult(True, False, "trusted_by_rule", klass,
                                       detail=f"auto-proceed: trusted '{klass}' on {host}")
            return PreflightResult(False, True, "approval_required", klass,
                                   detail=f"action '{klass}' requires approval")
        return PreflightResult(True, False, "ok")

    def execution_enabled(self) -> bool:
        """Real browser execution is permitted only with the explicit second
        confirmation flag, the provider selected, and uvx launchable."""
        from app.config import browser_execution_confirmed
        return (EXECUTION_WIRED and browser_execution_confirmed()
                and self.is_available())

    def run_task(self, *, goal: str, url: str,
                 autonomy_mode: str = "ASK_ALWAYS",
                 action: str = "navigate", action_args: dict | None = None,
                 approved: bool = False,
                 cancel_token: Any = None) -> dict[str, Any]:
        """Run a browser task behind the safety gates. Returns a structured
        result + action log. NEVER fakes success: gates refuse → refused /
        needs_approval; not confirmed → execution_not_wired; on real execution
        a timeout/error is reported honestly. Blocking (call via to_thread).

        `action` ∈ navigate|screenshot|click|type. `approved=True` (only set by
        the post-approval proceed path) bypasses the ACTION-approval gate — but
        NEVER the payment hard-block or the domain allow-list, which are
        re-checked here every time."""
        pre = self.preflight(goal=goal, url=url, action=action)
        actions: list[dict] = [{"step": "preflight", **pre.as_dict()}]
        # A granted approval clears ONLY an action-approval gate — payment and
        # allow-list failures (requires_approval is False) can never be bypassed.
        bypassed = (approved and not pre.allowed and pre.requires_approval
                    and pre.reason == "approval_required")
        if bypassed:
            actions.append({"step": "approval_bypass", "action_class": pre.action_class,
                            "note": "executing a human-approved action"})
        if not pre.allowed and not bypassed:
            status = "needs_approval" if pre.requires_approval else "refused"
            host = _host_of(url)
            proposed = (f"{pre.action_class or action} at {host or url}"
                        if pre.requires_approval else None)
            return {"status": status, "reason": pre.reason,
                    "action_class": pre.action_class, "detail": pre.detail,
                    "goal": goal, "url": url, "domain": host, "action": action,
                    "proposed_action": proposed,
                    "executed": False, "actions": actions,
                    "provider": self.name()}
        # Preflight passed. Require the explicit execution confirmation before
        # spawning the (heavy) MCP child. Otherwise report honestly.
        if not self.execution_enabled():
            actions.append({"step": "execute", "status": "execution_not_wired",
                            "would_launch": "uvx browser-use[cli] --mcp"})
            return {"status": "execution_not_wired", "reason": "execution_not_confirmed",
                    "detail": ("safety preflight PASSED; set "
                               "VANCE_BROWSER_EXECUTION_CONFIRMED=1 to run"),
                    "executed": False, "actions": actions,
                    "provider": self.name()}
        # Already cancelled before spawning the (heavy) child → stop honestly.
        if cancel_token is not None and getattr(cancel_token, "cancelled", False):
            actions.append({"step": "cancelled", "before": "execute"})
            return {"status": "cancelled", "reason": "user_cancelled",
                    "executed": False, "actions": actions, "provider": self.name()}
        # Real execution via the isolated MCP child (telemetry off, allowlist).
        # The cancel token's holder receives the child handle so an external
        # cancel can kill the tree mid-run; `cancelled` is polled cooperatively.
        env = self.safety_envelope()
        from app.services.browser_mcp_runner import run_smoke
        smoke = run_smoke(
            url, allowed_domains=list(env.domain_allowlist),
            timeout_s=float(env.max_session_seconds),
            telemetry_disabled=not env.telemetry_enabled,
            action=action, action_args=action_args or {},
            holder=(cancel_token.holder if cancel_token is not None else None),
            cancelled=((lambda: cancel_token.cancelled) if cancel_token is not None else None),
        )
        actions.extend(smoke.get("actions", []))
        return {"status": smoke.get("status", "error"),
                "reason": smoke.get("reason"),
                "detail": smoke.get("detail", ""),
                "executed": bool(smoke.get("executed")),
                "duration_s": smoke.get("duration_s"),
                "child_killed": smoke.get("child_killed"),
                "action": action,
                "screenshot_captured": smoke.get("screenshot_captured"),
                "page_state_preview": smoke.get("page_state_preview", ""),
                "actions": actions, "provider": self.name()}

    def status(self) -> dict[str, Any]:
        base = super().status()
        base["execution_wired"] = EXECUTION_WIRED
        base["uvx_present"] = self.uvx_present()
        base["launch"] = "uvx browser-use[cli] --mcp"
        return base


def select_browser_provider_from_config() -> None:
    """Register + activate the browser provider named by config. Idempotent;
    safe to call at startup. Default config keeps 'disabled' active."""
    from app.config import browser_provider_name
    from app.services.browser_provider import BROWSER_PROVIDERS
    name = browser_provider_name()
    if name == "browser-use-mcp":
        BROWSER_PROVIDERS.register(BrowserUseMCPProvider())
        BROWSER_PROVIDERS.set_active("browser-use-mcp")
    else:
        BROWSER_PROVIDERS.set_active("disabled")
