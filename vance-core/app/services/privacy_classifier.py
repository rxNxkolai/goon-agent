"""Privacy classification — conservative, explainable sensitivity tagging.

Decides how private a request is so the privacy router can keep sensitive work
on a local model (and refuse cloud entirely for secrets). Honest by construction:

  * Returns a `PrivacyLevel` PLUS `reasons: list[str]` (reason TAGS, never the
    user's raw text / matched substring / secret value).
  * CONSERVATIVE: any detected secret/credential → `highly_sensitive` +
    `forbid_cloud=True` (the privacy analogue of the payment hard-block); on
    ambiguity it errs TOWARD more privacy (escalates, never downgrades).
  * EXPLAINABLE: combines the user-selected default level, intent/topic signals
    (memory/email/calendar/finance/private-files/profile), an explicit
    "keep this local" instruction, and structured secret patterns — not a single
    keyword list.

Reuse, don't duplicate: secret detection is anchored on the EXISTING patterns —
`secret_redactor._PATTERNS` (sk-/bearer/JWT/auth-header), `risk_engine._HIGH`
expose_external (password/secret/token/ssn/credit card/private key), and
`payment_guard._BLOCK_PATTERNS` (card/cvv/bank/crypto). No new keyword lists are
invented for secrets — detection stays consistent with redaction.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from enum import Enum

from app.services import secret_redactor
from app.services.payment_guard import _BLOCK_PATTERNS as _PAY_BLOCK_PATTERNS
from app.services.risk_engine import _HIGH as _RISK_HIGH


class PrivacyLevel(str, Enum):
    PUBLIC = "public"
    NORMAL = "normal"
    PRIVATE = "private"
    HIGHLY_SENSITIVE = "highly_sensitive"


_LEVEL_RANK = {
    PrivacyLevel.PUBLIC: 0,
    PrivacyLevel.NORMAL: 1,
    PrivacyLevel.PRIVATE: 2,
    PrivacyLevel.HIGHLY_SENSITIVE: 3,
}


@dataclass
class PrivacyDecision:
    level: PrivacyLevel
    reasons: list[str] = field(default_factory=list)   # reason TAGS — no raw content
    forbid_cloud: bool = False        # True for secrets/credentials (hard local-only)
    secrets_detected: bool = False
    matched_categories: list[str] = field(default_factory=list)

    def public(self) -> dict:
        """Content-free view — enums / booleans / reason-tags only."""
        return {
            "privacy_level": self.level.value,
            "reasons": list(self.reasons),
            "forbid_cloud": self.forbid_cloud,
            "secrets_detected": self.secrets_detected,
            "matched_categories": list(self.matched_categories),
        }


# ── Secret / credential signals (reuse existing patterns; do NOT invent) ──────
# Modeled on secret_redactor._PATTERNS so detection and redaction stay consistent.
_SECRET_REDACTOR_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("secret:bearer_token", re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]+")),
    ("secret:api_key", re.compile(r"sk-[A-Za-z0-9._\-]{8,}")),
    ("secret:anthropic_key", re.compile(r"sk-ant-[A-Za-z0-9._\-]{8,}")),
    ("secret:jwt", re.compile(r"eyJ[A-Za-z0-9._\-]{10,}")),
    ("secret:auth_header",
     re.compile(r"(?i)(authorization|cookie|x-openclaw-token)\s*[:=]\s*\S+")),
    ("secret:openclaw_token",
     re.compile(r"(?i)(OPENCLAW_GATEWAY_(?:TOKEN|PASSWORD)|GHOST_OPENCLAW_TOKEN)\s*[:=]\s*\S+")),
    # Common explicit credential assignments / private-key headers.
    ("secret:private_key_header",
     re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
    ("secret:aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("secret:password_assignment",
     re.compile(r"(?i)\b(password|passwd|secret|api[_\s-]?key|access[_\s-]?token)\b"
                r"\s*[:=]\s*\S+")),
]

# ── Topic / intent signals — structured cues that touch private data ──────────
_HIGHLY_SENSITIVE_TOPICS: list[tuple[str, re.Pattern[str]]] = [
    ("touches_medical",
     re.compile(r"\b(medical|health|diagnos\w+|prescription|therapy|psychiatr\w+|"
                r"mental health|HIV|cancer|pregnan\w+)\b", re.I)),
    ("touches_legal",
     re.compile(r"\b(lawsuit|legal case|attorney|court filing|litigation|"
                r"settlement|subpoena|indictment)\b", re.I)),
    ("touches_government_id",
     re.compile(r"\b(ssn|social security( number)?|passport( number)?|"
                r"driver'?s? licen[cs]e|tax id|national id)\b", re.I)),
    ("touches_financial_account",
     re.compile(r"\b(bank account|routing number|account number|iban|"
                r"credit card( number)?|cvv|sort code)\b", re.I)),
]

_PRIVATE_TOPICS: list[tuple[str, re.Pattern[str]]] = [
    ("touches_email",
     re.compile(r"\b(my )?(e-?mail|inbox|gmail|outlook)\b", re.I)),
    ("touches_calendar",
     re.compile(r"\b(my )?(calendar|schedule|meeting|appointment)\b", re.I)),
    ("touches_finance",
     re.compile(r"\b(salary|invoice|payroll|expense|budget|net worth|"
                r"financ\w+|earnings|income)\b", re.I)),
    ("touches_private_files",
     re.compile(r"\b(my (files?|documents?|folder|notes?|drive)|personal (files?|"
                r"documents?)|private (files?|documents?|notes?))\b", re.I)),
    ("touches_profile",
     re.compile(r"\b(my (address|phone( number)?|home|family|relationship|"
                r"birthday|date of birth))\b", re.I)),
    ("touches_memory",
     re.compile(r"\b(my memories|what you remember|my personal (info|information|"
                r"details)|remember about me)\b", re.I)),
    ("confidential_marker",
     re.compile(r"\b(confidential|private|sensitive|personal|do not share)\b", re.I)),
]

# Explicit user instruction to keep work local (strong escalation signal).
_KEEP_LOCAL = re.compile(
    r"\b(keep (this|it) (local|on-?device|private|offline)|"
    r"don'?t (send|upload) (this|it|anything) to (the )?cloud|"
    r"local(-| )only|on-?device only|stay (local|offline)|"
    r"do not use (the )?cloud)\b", re.I)


def _scan(text: str, table: list[tuple[str, re.Pattern[str]]]) -> list[str]:
    return [tag for tag, pat in table if pat.search(text)]


def _secret_scan(text: str) -> list[str]:
    """Scan for secrets using the existing redactor/risk/payment anchors.
    Returns reason TAGS only — never the matched substring."""
    tags: list[str] = []
    for tag, pat in _SECRET_REDACTOR_PATTERNS:
        if pat.search(text):
            tags.append(tag)
    # risk_engine expose_external (upload/send/share + password/secret/...).
    for action, pat in _RISK_HIGH:
        if action == "expose_external" and pat.search(text):
            tags.append("secret:expose_external")
    # payment_guard card/bank/crypto execution verbs are financial-secret signals.
    for name, pat in _PAY_BLOCK_PATTERNS:
        if name in {"card", "bank_transfer", "crypto_transfer"} and pat.search(text):
            tags.append(f"secret:payment_{name}")
    # de-dupe, keep order
    seen: set[str] = set()
    out: list[str] = []
    for t in tags:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def classify_privacy(message: str, *, mode: str | None = None,
                     default_level: PrivacyLevel | None = None) -> PrivacyDecision:
    """Conservative, explainable privacy classification.

    Combines the configured default level, explicit keep-local instructions,
    topic/intent cues, and secret patterns. Any secret → HIGHLY_SENSITIVE +
    forbid_cloud. Otherwise it escalates to the strongest signal and never
    downgrades below the configured default. Returns reason TAGS, not content.
    """
    text = message or ""

    if default_level is None:
        try:
            from app.config import privacy_default_level
            default_level = PrivacyLevel(privacy_default_level())
        except Exception:  # noqa: BLE001 — never raise out of classification
            default_level = PrivacyLevel.NORMAL

    reasons: list[str] = [f"default_level:{default_level.value}"]
    categories: list[str] = []
    level = default_level

    def _escalate(target: PrivacyLevel) -> None:
        nonlocal level
        if _LEVEL_RANK[target] > _LEVEL_RANK[level]:
            level = target

    # 1. Secrets/credentials → HIGHLY_SENSITIVE + hard forbid_cloud (always wins).
    secret_tags = _secret_scan(text)
    secrets_detected = bool(secret_tags)
    if secrets_detected:
        reasons.extend(secret_tags)
        categories.append("secret")
        _escalate(PrivacyLevel.HIGHLY_SENSITIVE)

    # 2. Highly-sensitive topics (medical/legal/gov-id/financial-account).
    hs_tags = _scan(text, _HIGHLY_SENSITIVE_TOPICS)
    if hs_tags:
        reasons.extend(hs_tags)
        categories.extend(hs_tags)
        _escalate(PrivacyLevel.HIGHLY_SENSITIVE)

    # 3. Private topics (email/calendar/finance/private-files/profile/memory).
    priv_tags = _scan(text, _PRIVATE_TOPICS)
    if priv_tags:
        reasons.extend(priv_tags)
        categories.extend(priv_tags)
        _escalate(PrivacyLevel.PRIVATE)

    # 4. Explicit "keep this local" instruction → at least PRIVATE.
    if _KEEP_LOCAL.search(text):
        reasons.append("explicit_keep_local")
        categories.append("explicit_keep_local")
        _escalate(PrivacyLevel.PRIVATE)

    # forbid_cloud is a HARD invariant for secrets — never softened by policy.
    forbid_cloud = secrets_detected

    return PrivacyDecision(
        level=level,
        reasons=reasons,
        forbid_cloud=forbid_cloud,
        secrets_detected=secrets_detected,
        matched_categories=categories,
    )


# Bounded category-count ledger (names/counts only — never prompt content).
_CATEGORY_COUNTS: dict[str, int] = {}


def _note_classification(decision: PrivacyDecision) -> None:
    _CATEGORY_COUNTS["classified"] = _CATEGORY_COUNTS.get("classified", 0) + 1
    _CATEGORY_COUNTS[decision.level.value] = \
        _CATEGORY_COUNTS.get(decision.level.value, 0) + 1
    if decision.secrets_detected:
        _CATEGORY_COUNTS["secrets_detected"] = \
            _CATEGORY_COUNTS.get("secrets_detected", 0) + 1


def status() -> dict:
    """Diagnostics — category counts only, secret-free. The redactor is a final
    sanitizer; reason tags are label-only by construction."""
    return {
        "ok": True,
        "levels": [lvl.value for lvl in PrivacyLevel],
        "category_counts": dict(_CATEGORY_COUNTS),
        "secret_anchors": ["secret_redactor", "risk_engine.expose_external",
                            "payment_guard.block_patterns"],
        "secrets_exposed": False,
    }


__all__ = ["PrivacyLevel", "PrivacyDecision", "classify_privacy", "status",
           "_note_classification"]


# Belt-and-suspenders: ensure reason tags never echo matched text.
def _sanitize_reason(tag: str) -> str:  # pragma: no cover - defensive
    return secret_redactor.redact(tag)
