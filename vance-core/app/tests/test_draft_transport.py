"""Draft-first email/calendar transport — builds drafts, NEVER sends.

Real send is OAuth-gated and OFF. These tests prove the transport prepares a
structured draft/proposal, never delivers, and is honest about the blocker.
No network is touched.
"""

from __future__ import annotations

from app.services import draft_transport


def test_email_draft_is_draft_only_never_sent():
    d = draft_transport.build_email_draft(source_message="draft an email to Sam about lunch")
    assert d["kind"] == "email_draft"
    assert d["transport"] == "gmail"
    assert d["sent"] is False
    assert d["send_enabled"] is False
    assert d["send_blocked_reason"] == "oauth_not_configured"
    assert d["requires_approval"] is True
    # honest recipient parse — never an invented contact
    assert d["recipient_known"] is True
    assert "Sam" in d["to"]


def test_email_draft_unknown_recipient_is_honest():
    d = draft_transport.build_email_draft(source_message="draft an email")
    assert d["recipient_known"] is False
    assert d["to"] == "(recipient)"
    assert d["sent"] is False


def test_send_email_is_hard_off():
    res = draft_transport.send_email(draft_transport.build_email_draft())
    assert res["ok"] is False
    assert res["sent"] is False
    assert res["reason"] == "oauth_not_configured"


def test_calendar_proposal_is_proposal_only():
    p = draft_transport.build_calendar_proposal(
        source_message="prepare a meeting about Q3 planning")
    assert p["kind"] == "calendar_proposal"
    assert p["transport"] == "google_calendar"
    assert p["sent"] is False
    assert p["send_enabled"] is False
    res = draft_transport.send_calendar(p)
    assert res["ok"] is False and res["sent"] is False
    assert res["reason"] == "oauth_not_configured"


def test_status_reports_send_disabled():
    s = draft_transport.status()
    assert s["ok"] is True
    assert s["mode"] == "draft_first"
    assert s["email_send_enabled"] is False
    assert s["calendar_send_enabled"] is False
    assert s["oauth_configured"] is False
    assert s["reason"] == "oauth_not_configured"
