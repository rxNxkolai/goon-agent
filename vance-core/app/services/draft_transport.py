"""Draft-first email / calendar transport — builds drafts, NEVER sends.

Doctrine (alpha): Vance prepares outward-facing communications as **drafts /
proposals only**. There is intentionally NO send path:

  * `build_email_draft` / `build_calendar_proposal` produce a structured,
    human-reviewable object with `sent=False` and an explicit
    `send_blocked_reason`.
  * `send_email` / `send_calendar` ALWAYS return a blocked result — they make
    no network call and never deliver. Real send is gated behind Google OAuth,
    which is not configured; flipping it on is a deliberate future change.

Nothing here is faked: a draft is honestly a draft, and a "send" is honestly
refused with the exact blocker. No secrets, no credentials, no network.
"""

from __future__ import annotations

import re
from typing import Any

# Real send is OAuth-gated and intentionally OFF for alpha. This is the single
# honest blocker string surfaced everywhere (drafts, send attempts, doctor).
OAUTH_BLOCKER = "oauth_not_configured"

_TO_RE = re.compile(r"\bto\s+(?:my\s+)?(?P<who>[\w .@'-]+?)"
                    r"(?:\s+(?:saying|about|that|regarding|re:?)\b|[.!?]|$)", re.I)
_ABOUT_RE = re.compile(r"\b(?:about|regarding|re:?|saying)\s+(?P<topic>.+?)(?:[.!?]|$)", re.I)


def _clean(s: str | None) -> str | None:
    if s is None:
        return None
    s = s.strip().strip("\"'").strip()
    return s or None


def _parse_recipient(message: str) -> str | None:
    m = _TO_RE.search(message or "")
    return _clean(m.group("who")) if m else None


def _parse_topic(message: str) -> str | None:
    m = _ABOUT_RE.search(message or "")
    return _clean(m.group("topic")) if m else None


def build_email_draft(*, to: str | None = None, subject: str | None = None,
                      body: str | None = None,
                      source_message: str = "") -> dict[str, Any]:
    """Build a structured email DRAFT. Never sends. Light, deterministic parse
    of recipient/topic from `source_message` when fields are not given —
    honest placeholders ("(recipient)") when unknown, never invented contacts."""
    recipient = _clean(to) or _parse_recipient(source_message)
    topic = _parse_topic(source_message)
    subj = _clean(subject) or (f"Re: {topic}" if topic else "(no subject)")
    text = _clean(body) or (
        "Hi,\n\n"
        + (f"Following up regarding {topic}.\n\n" if topic else "")
        + "[Draft prepared by Vance — review and edit before sending.]\n\n"
        + "Thanks"
    )
    return {
        "kind": "email_draft",
        "transport": "gmail",
        "to": recipient or "(recipient)",
        "recipient_known": recipient is not None,
        "subject": subj,
        "body": text,
        "sent": False,
        "send_enabled": False,
        "send_blocked_reason": OAUTH_BLOCKER,
        "requires_approval": True,
    }


def build_calendar_proposal(*, title: str | None = None, when: str | None = None,
                            attendees: list[str] | None = None,
                            source_message: str = "") -> dict[str, Any]:
    """Build a calendar PROPOSAL (draft only). Never creates/sends an invite.
    Real invite creation is OAuth-gated and OFF."""
    topic = _parse_topic(source_message)
    who = _parse_recipient(source_message)
    invitees = list(attendees) if attendees else ([who] if who else [])
    return {
        "kind": "calendar_proposal",
        "transport": "google_calendar",
        "title": _clean(title) or (topic or "(event title)"),
        "when": _clean(when) or "(time TBD — confirm before scheduling)",
        "attendees": invitees,
        "attendees_known": bool(invitees),
        "sent": False,
        "send_enabled": False,
        "send_blocked_reason": OAUTH_BLOCKER,
        "requires_approval": True,
    }


def send_email(draft: dict[str, Any] | None = None) -> dict[str, Any]:
    """HARD-OFF. Real Gmail send is OAuth-gated and not configured. Makes NO
    network call and delivers nothing — returns an honest blocked result."""
    return {
        "ok": False, "sent": False, "reason": OAUTH_BLOCKER,
        "detail": ("Gmail send is intentionally disabled (no OAuth). Vance "
                   "prepared a draft for you to review and send yourself."),
        "transport": "gmail",
    }


def send_calendar(proposal: dict[str, Any] | None = None) -> dict[str, Any]:
    """HARD-OFF. Real Google Calendar invite creation is OAuth-gated and not
    configured. Makes NO network call — returns an honest blocked result."""
    return {
        "ok": False, "sent": False, "reason": OAUTH_BLOCKER,
        "detail": ("Calendar invite creation is intentionally disabled (no "
                   "OAuth). Vance prepared a proposal for you to confirm."),
        "transport": "google_calendar",
    }


def status() -> dict[str, Any]:
    """Diagnostics/doctor view. Honest: send is disabled, draft-first only."""
    return {
        "ok": True,
        "mode": "draft_first",
        "email_send_enabled": False,
        "calendar_send_enabled": False,
        "oauth_configured": False,
        "reason": OAUTH_BLOCKER,
        "transports": ["gmail", "google_calendar"],
        "note": "Drafts/proposals only — real send is OAuth-gated and off.",
    }
