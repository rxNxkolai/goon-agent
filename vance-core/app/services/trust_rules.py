"""Scoped standing approval rules ("trust this action").

When a user approves an action they may promote it into a scoped trust rule so
Vance won't ask again — but ONLY inside the exact scope (domain + action class),
and ONLY for an allowlist of safe, reversible classes. Payment, checkout,
purchase, login, credentials, and destructive actions are NEVER rule-able
(deny-by-default). Every trusted auto-proceed is still fully logged + receipted.

In-memory + thread-safe (dev/local). The provider preflight consults this BEFORE
asking for approval; the payment hard-block runs earlier and is never reachable
by a rule.
"""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

# Safe, reversible classes a user may trust. Deny-by-default: anything not here
# is NOT rule-able.
RULEABLE = {"click", "type", "form_submit", "scroll", "extract_content",
            "get_html", "navigate", "web_search", "schedule_dry_run"}
# Never rule-able — even if asked. (Defense-in-depth; payment is also hard-blocked
# earlier in preflight and can never reach a rule check.)
FORBIDDEN = {"payment", "checkout", "purchase", "login", "credential",
             "password", "download", "file_upload", "delete", "overwrite"}


def _norm(domain: str) -> str:
    return (domain or "").strip().lower().lstrip("www.")


@dataclass
class TrustRule:
    id: str
    domain: str
    action_class: str
    created_at: float = field(default_factory=time.time)
    expires_at: float | None = None
    max_uses: int | None = None
    uses: int = 0
    created_by: str | None = None

    def active(self, now: float | None = None) -> bool:
        now = now or time.time()
        if self.expires_at is not None and now >= self.expires_at:
            return False
        if self.max_uses is not None and self.uses >= self.max_uses:
            return False
        return True

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "domain": self.domain,
                "action_class": self.action_class, "created_at": self.created_at,
                "expires_at": self.expires_at, "max_uses": self.max_uses,
                "uses": self.uses, "active": self.active()}


class TrustRuleStore:
    def __init__(self) -> None:
        self._rules: dict[str, TrustRule] = {}
        self._lock = threading.RLock()

    def is_ruleable(self, action_class: str) -> bool:
        ac = (action_class or "").lower()
        return ac in RULEABLE and ac not in FORBIDDEN

    def add(self, domain: str, action_class: str, *, ttl_seconds: int | None = None,
            max_uses: int | None = None, created_by: str | None = None
            ) -> TrustRule | None:
        """Create a scoped rule. Returns None if the class is not rule-able
        (forbidden / not on the safe allowlist) — never creates a payment/login
        rule."""
        ac = (action_class or "").lower()
        if not self.is_ruleable(ac):
            return None
        dom = _norm(domain)
        if not dom:
            return None
        rule = TrustRule(
            id=f"trust_{uuid.uuid4().hex[:12]}", domain=dom, action_class=ac,
            expires_at=(time.time() + ttl_seconds) if ttl_seconds else None,
            max_uses=max_uses, created_by=created_by)
        with self._lock:
            self._rules[rule.id] = rule
        return rule

    def matches(self, domain: str, action_class: str, *, consume: bool = False
                ) -> TrustRule | None:
        """Return an ACTIVE matching rule (exact domain + class) or None. A
        forbidden class never matches. `consume=True` increments the use count
        (call only when actually auto-proceeding)."""
        ac = (action_class or "").lower()
        if ac in FORBIDDEN or ac not in RULEABLE:
            return None
        dom = _norm(domain)
        with self._lock:
            for r in self._rules.values():
                if r.domain == dom and r.action_class == ac and r.active():
                    if consume:
                        r.uses += 1
                    return r
        return None

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [r.public() for r in self._rules.values()]

    def revoke(self, rule_id: str) -> bool:
        with self._lock:
            return self._rules.pop(rule_id, None) is not None

    def status(self) -> dict[str, Any]:
        with self._lock:
            active = sum(1 for r in self._rules.values() if r.active())
            return {"ok": True, "total": len(self._rules), "active": active,
                    "ruleable_classes": sorted(RULEABLE),
                    "never_ruleable": sorted(FORBIDDEN),
                    "note": "auto-proceed only inside exact domain+class scope; "
                            "payment/login/credentials never rule-able"}


TRUST_RULES = TrustRuleStore()
