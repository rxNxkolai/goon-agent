"""Risk classification — SAFETY_AND_APPROVAL_SPEC §risk levels.

`safe → medium → high → blocked`. Classification is by intent/action +
arguments + destination + autonomy mode. Payment intent is delegated to
`payment_guard` and always wins (→ blocked). `POWER` autonomy NEVER
downgrades `high` or `blocked` (spec invariant).

This engine only *decides*; it never executes. The task engine consults
it before any action and pauses/blocks accordingly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

from app.services.payment_guard import classify_payment

RiskLevel = Literal["safe", "medium", "high", "blocked"]
AutonomyMode = Literal["ASK_ALWAYS", "AUTO_SAFE", "AUTO_MEDIUM", "POWER"]

# Compose/draft verbs: producing TEXT (an email, message, note, reply, etc.).
# A compose request only writes words; it never delivers anything. These never
# count as a SEND — see `_SEND_INTENT` for the (separate) delivery intent.
_COMPOSE_VERB = re.compile(
    r"\b(draft|write|compose|rewrite|reword|rephrase|polish|edit|revise|"
    r"proofread|help me (?:write|draft|compose)|make me (?:an?|some)|"
    r"put together|come up with|jot down)\b", re.I)
# Artifacts a compose request produces (so "draft a plan" stays planning, but
# "draft an email/message/note" is a comms compose).
_COMPOSE_ARTIFACT = re.compile(
    r"\b(e-?mail|message|note|reply|response|letter|memo|text|dm|"
    r"(?:slack|discord) message)\b", re.I)

# Explicit SEND/deliver intent — the ONLY thing that makes an email high-risk.
# Matches real delivery verbs ("send/shoot off/fire off/email X to <recipient>/
# send this to <addr>"), NOT the mere presence of the word "email".
_SEND_INTENT = re.compile(
    r"\b(send|shoot off|fire off|shoot over|deliver|dispatch|"
    r"send out|blast out|send off)\b", re.I)
# "email <something> to <recipient>" / "email <addr>" used as a VERB = deliver.
_EMAIL_VERB = re.compile(
    r"\bemail\s+(?:this|that|it|them|him|her|the\b.*)\s+to\b|"
    r"\bemail\s+[\w.+-]+@[\w.-]+", re.I)

# High-risk: irreversible / outward-facing / shared-state changes.
# NOTE: send_email is intentionally NOT a simple keyword match here — it is
# decided in `classify()` from an explicit SEND intent so a bare "draft an
# email" is never mistaken for a send. See BUG-1 fix.
_HIGH = [
    ("post_content", re.compile(r"\b(post|publish|tweet|share publicly)\b", re.I)),
    ("submit_form", re.compile(r"\bsubmit (the )?form\b|\bsubmit\b.*\bform\b", re.I)),
    ("calendar_invite", re.compile(r"\b(send|create) (a )?(calendar )?invite\b|"
                                   r"\binvite .* to (the )?(meeting|event|calendar)\b", re.I)),
    ("change_shared_calendar", re.compile(r"\b(change|move|cancel|update) (the )?"
                                          r"(shared )?(calendar|meeting|event)\b", re.I)),
    ("delete_file", re.compile(r"\b(delete|remove|rm|erase) (the )?(file|folder|directory)\b",
                               re.I)),
    ("overwrite_file", re.compile(r"\boverwrite|replace the contents of\b", re.I)),
    ("dangerous_shell", re.compile(r"\b(run|execute) .*(shell|command|powershell|bash|cmd)\b",
                                   re.I)),
    ("expose_external", re.compile(r"\b(upload|send|share) .*(password|secret|token|ssn|"
                                   r"credit card|private key)\b", re.I)),
]

# Medium-risk: local mutation / prepared-but-not-committed.
_MEDIUM = [
    ("create_file", re.compile(r"\b(create|make|save) (a )?(new )?(file|document)\b", re.I)),
    ("edit_draft", re.compile(r"\b(edit|update|revise) (the )?(draft|document|file)\b", re.I)),
    ("browser_navigate", re.compile(r"\b(go to|navigate to|open the website|browse to|"
                                    r"visit)\b", re.I)),
    ("fill_form", re.compile(r"\bfill (in|out) (the )?form\b", re.I)),
    ("draft_email", re.compile(r"\bdraft (an? )?e-?mail\b|\bwrite (an? )?e-?mail\b", re.I)),
    ("calendar_draft", re.compile(r"\b(draft|prepare) (a )?(calendar )?(event|meeting)\b", re.I)),
    # compose_text is handled in classify() (compose verb + comms artifact, no
    # send). Listed here for documentation; the real match is the explicit
    # `_COMPOSE_VERB`/`_COMPOSE_ARTIFACT` check so phrasings like "draft a short,
    # friendly email" (adjectives between draft and email) are still caught.
]

# Safe: read / summarize / search / plan / open app / prepare text.
_SAFE = [
    ("open_app", re.compile(r"\b(open|launch|start) (notepad|calculator|calc|app)\b", re.I)),
    ("summarize", re.compile(r"\b(summari[sz]e|tl;?dr|recap)\b", re.I)),
    ("search", re.compile(r"\b(search|look up|find|google)\b", re.I)),
    ("plan", re.compile(r"\b(plan|outline|brainstorm|draft a plan)\b", re.I)),
    ("read", re.compile(r"\b(read|show|list|view|check) (the )?(file|notes?|state)\b", re.I)),
]

_NO_SEND = re.compile(r"\b(do ?n.?t|do not|without) (send|sending|submit|email it)\b", re.I)


@dataclass
class RiskDecision:
    level: RiskLevel
    action_type: str
    reason: str
    payment_related: bool = False
    destination: str | None = None
    data_involved: str | None = None
    matched: list[str] = field(default_factory=list)

    @property
    def requires_approval(self) -> bool:
        return self.level == "high"

    @property
    def is_blocked(self) -> bool:
        return self.level == "blocked"


def classify(message: str, *, autonomy_mode: AutonomyMode = "ASK_ALWAYS") -> RiskDecision:
    text = message or ""

    # 1. Payment always wins.
    pay = classify_payment(text)
    if pay.blocked:
        return RiskDecision("blocked", "payment", pay.reason, payment_related=True,
                            matched=pay.matched)

    # 2. Email intent: SEND vs COMPOSE (BUG-1 fix).
    #   * A genuine SEND/deliver intent → high-risk `send_email` (approval-gated).
    #   * A COMPOSE/DRAFT request with NO send verb → never send_email. The
    #     narrow `draft_email`/`calendar_draft` deterministic drafts are handled
    #     in the medium loop below; broader compose ("draft a short, friendly
    #     email to my landlord and give me a checklist") → `compose_text`, which
    #     the task engine answers in full on the local model.
    explicit_no_send = bool(_NO_SEND.search(text))
    has_email_addr = bool(re.search(r"[\w.+-]+@[\w.-]+\.\w+", text))
    mentions_email = bool(re.search(r"\be-?mail\b", text, re.I)) or has_email_addr
    is_compose = bool(_COMPOSE_VERB.search(text) and _COMPOSE_ARTIFACT.search(text))
    # SEND intent = a deliver verb (send/shoot off/...), OR "email <x> to" /
    # "email <addr>" used as a verb. "send this to <addr>" counts because a
    # send verb + a real email address is unambiguous delivery.
    has_send_intent = bool(
        _SEND_INTENT.search(text) or _EMAIL_VERB.search(text)
        or (_SEND_INTENT.search(text) and has_email_addr))
    # A bare "draft/write an email" is compose, never send — even if a stray
    # "send" word appears, "do not send" forces compose.
    if mentions_email and has_send_intent and not explicit_no_send:
        return RiskDecision(
            "high", "send_email",
            "high-risk action 'send_email': sends an email (outward-facing, "
            "irreversible) — explicit approval required",
            payment_related=pay.is_payment_related, destination=_dest(text))

    # 3. High-risk (non-email outward-facing / shared-state changes).
    for action, pat in _HIGH:
        if pat.search(text):
            return RiskDecision(
                "high", action,
                f"high-risk action '{action}': irreversible/outward-facing — "
                f"explicit approval required",
                payment_related=pay.is_payment_related,
                destination=_dest(text),
            )

    # 4. Medium-risk.
    for action, pat in _MEDIUM:
        if pat.search(text):
            return RiskDecision("medium", action,
                                f"medium-risk action '{action}': local/prepared change",
                                payment_related=pay.is_payment_related)

    # 4b. Compose/draft TEXT (email/message/note/reply/letter) with no send —
    # produce real text via the local model. Caught here (after the narrow
    # draft_email pattern) so adjective-laden phrasings still route to compose.
    if is_compose:
        return RiskDecision("medium", "compose_text",
                            "compose request (draft/write text, no send) — "
                            "produces text only, never delivers",
                            payment_related=pay.is_payment_related)

    # 5. Safe.
    for action, pat in _SAFE:
        if pat.search(text):
            return RiskDecision("safe", action, f"safe action '{action}'",
                                payment_related=pay.is_payment_related)

    # 6. Default: unknown → treat as safe planning (no execution power).
    return RiskDecision("safe", "general", "no risky action detected — planning only",
                        payment_related=pay.is_payment_related)


def _dest(text: str) -> str | None:
    m = re.search(r"\bto (my )?([\w .@-]+?)(?:\s+(?:saying|about|that|regarding)\b|[.!?]|$)",
                  text, re.I)
    return m.group(2).strip() if m else None


# POWER must never downgrade high/blocked (spec invariant). It only lets
# safe/medium auto-proceed; high still pauses, blocked still blocks.
def auto_proceeds(level: RiskLevel, autonomy_mode: AutonomyMode) -> bool:
    if level in {"high", "blocked"}:
        return False
    if level == "safe":
        return autonomy_mode in {"AUTO_SAFE", "AUTO_MEDIUM", "POWER"}
    if level == "medium":
        return autonomy_mode in {"AUTO_MEDIUM", "POWER"}
    return False
