"""Voice Gateway — the HONEST bridge behind the OpenAI-compatible /v1 surface.

ElevenLabs (or any OpenAI-compatible Custom-LLM consumer) sends chat messages
here over voice. This module:

  * Tracks lightweight, content-FREE voice sessions (counts/ids/flags only —
    NEVER raw transcript text), capped to the last N sessions.
  * Applies a VOICE-SAFE policy by REUSING the existing safety stack
    (`payment_guard`, `risk_engine`, `privacy_classifier`) — it invents no new
    keyword lists. Voice can NEVER bypass an approval or execute a blocked class.
  * Bridges to a reply via the HONEST text path: voice-safe status questions are
    answered from real Vance data where cheap; general text uses
    `local_text.run_quick_text` ONLY when a local model is available; otherwise
    it returns an honest "the reply model is offline / needs setup" line. It
    NEVER fabricates model output and NEVER routes a secret to the cloud.

Guardrails (all enforced here):
  * Payment / send-email / send-invite / secrets / shell / destructive / login /
    credential → BLOCKED with a spoken refusal. No execution path, no approval.
  * Anything that would need an approval in the app → spoken "that needs your
    approval in the Vance app, I've noted it." We do NOT auto-approve; we may
    record a content-free draft-first task marker.
  * Tools are NOT executed through voice in v1 (documented blocker).
  * Secrets / highly_sensitive → a privacy-safe spoken line; the secret is never
    echoed and never sent to the cloud.
"""

from __future__ import annotations

import threading
import time
import uuid
from collections import OrderedDict
from typing import Any

from app.services import secret_redactor
from app.services.payment_guard import classify_payment
from app.services.privacy_classifier import PrivacyLevel, classify_privacy
from app.services.risk_engine import classify as classify_risk

# Cap stored sessions — content-free, last N only.
_MAX_SESSIONS = 200

# Voice-safe policy taxonomy (for diagnostics display — no keyword lists here;
# the actual decisions reuse payment_guard/risk_engine/privacy_classifier).
ALLOWED_CLASSES = [
    "ask_question",
    "summarize_status",
    "check_last_run",
    "check_task_status",
    "create_draft_task",
    "stage_memory_candidate",
    "propose_browser_or_search_task",
]
BLOCKED_CLASSES = [
    "payment",
    "send_email",
    "send_calendar_invite",
    "expose_secret",
    "run_shell",
    "destructive_action",
    "login_or_credential",
]

# Spoken lines — short, voice-friendly, NEVER echo user content/secrets.
_REFUSAL_LINE = ("I can't do that over voice. For your safety, voice can't make "
                 "payments, send messages, run commands, or handle credentials.")
_APPROVAL_LINE = ("That needs your approval in the Vance app. I've noted it so "
                  "you can review and approve it there.")
_SECRET_LINE = ("I noticed something sensitive in that, so I won't repeat it or "
                "send it anywhere. Let's keep that in the Vance app instead.")
_PRIVACY_LOCAL_LINE = ("That looks private, so I'll keep it on your device. I "
                       "can't process it over voice right now, but you can "
                       "handle it in the Vance app.")
_OFFLINE_LINE = ("I'm online, but the reply model isn't set up yet, so I can't "
                 "generate a full answer right now. Once a local model is "
                 "available I'll be able to help with this.")


class _VoiceSession:
    __slots__ = ("voice_session_id", "user_id", "message_count", "tasks_created",
                 "receipts_created", "required_approval", "phone_initiated",
                 "created_at", "last_at")

    def __init__(self, voice_session_id: str, user_id: str | None, phone: bool):
        self.voice_session_id = voice_session_id
        self.user_id = user_id
        self.message_count = 0
        self.tasks_created: list[str] = []
        self.receipts_created: list[str] = []
        self.required_approval = False
        self.phone_initiated = bool(phone)
        self.created_at = time.time()
        self.last_at = self.created_at

    def public(self) -> dict[str, Any]:
        """Content-free view — counts/ids/flags only, never transcript text."""
        return {
            "voice_session_id": self.voice_session_id,
            "user_id": self.user_id,
            "message_count": self.message_count,
            "tasks_created": list(self.tasks_created),
            "receipts_created": list(self.receipts_created),
            "required_approval": self.required_approval,
            "phone_initiated": self.phone_initiated,
            "created_at": self.created_at,
        }


_SESSIONS: "OrderedDict[str, _VoiceSession]" = OrderedDict()
_LOCK = threading.RLock()


def _get_or_create(session_id: str | None, user_id: str | None,
                   phone: bool) -> _VoiceSession:
    with _LOCK:
        sid = (session_id or "").strip() or f"vs-{uuid.uuid4().hex[:16]}"
        sess = _SESSIONS.get(sid)
        if sess is None:
            sess = _VoiceSession(sid, user_id, phone)
            _SESSIONS[sid] = sess
            # Cap — evict oldest beyond the limit.
            while len(_SESSIONS) > _MAX_SESSIONS:
                _SESSIONS.popitem(last=False)
        else:
            _SESSIONS.move_to_end(sid)
            if user_id and not sess.user_id:
                sess.user_id = user_id
            if phone:
                sess.phone_initiated = True
        sess.message_count += 1
        sess.last_at = time.time()
        return sess


# ── Voice-safe policy (reuses the existing safety stack) ──────────────────────

def classify_voice_action(message: str) -> dict[str, Any]:
    """Decide whether a voice turn is allowed / approval-required / blocked.

    Reuses payment_guard (hard-block payments), risk_engine (high → approval,
    blocked → blocked), and privacy_classifier (secrets/highly_sensitive →
    handled by the caller as a privacy-safe spoken line). Returns a content-free
    decision dict; `reason` is a label tag, never the user's text.
    """
    text = message or ""

    # 1. Payment hard-block ALWAYS wins (never softened by voice).
    pay = classify_payment(text)
    if pay.blocked:
        return {"allowed": False, "requires_approval": False, "blocked": True,
                "blocked_class": "payment",
                "reason": "payment_execution_hard_blocked"}

    # 2. Risk engine — blocked or high-risk outward/destructive actions.
    risk = classify_risk(text)
    if risk.is_blocked:
        return {"allowed": False, "requires_approval": False, "blocked": True,
                "blocked_class": risk.action_type or "blocked",
                "reason": f"risk_blocked:{risk.action_type}"}
    if risk.requires_approval:
        # High-risk (send email/invite, submit form, delete/overwrite, shell,
        # expose secret) — voice can NEVER auto-run these. Sends (email/calendar)
        # and the most dangerous classes (shell / expose secret / destructive) are
        # BLOCKED over voice per the voice-safe policy ("voice cannot send
        # emails/calendar invites"); anything else becomes approval-required
        # (noted in the app, never auto-run).
        if risk.action_type in {"dangerous_shell", "expose_external",
                                 "delete_file", "overwrite_file",
                                 "send_email", "calendar_invite"}:
            return {"allowed": False, "requires_approval": False, "blocked": True,
                    "blocked_class": risk.action_type,
                    "reason": f"voice_blocked_high_risk:{risk.action_type}"}
        return {"allowed": False, "requires_approval": True, "blocked": False,
                "blocked_class": None,
                "reason": f"requires_approval:{risk.action_type}"}

    # 3. Safe / medium — allowed over voice (draft-first, status, ask, propose).
    return {"allowed": True, "requires_approval": False, "blocked": False,
            "blocked_class": None, "reason": f"voice_safe:{risk.action_type}"}


# ── Honest reply generation ───────────────────────────────────────────────────

def _answer_status_question(message: str) -> str | None:
    """Answer cheap, voice-safe status questions from REAL Vance data. Returns a
    spoken line, or None if this isn't a status question (caller then tries the
    general text path)."""
    text = (message or "").lower()
    status_markers = ("status", "last run", "last task", "what did you do",
                      "how many tasks", "what's pending", "what is pending",
                      "any pending", "recent task", "task status")
    if not any(m in text for m in status_markers):
        return None
    try:
        from app.services.task_store import TASK_STORE
        st = TASK_STORE.status()
        total = st.get("total", st.get("count", 0))
        return (f"Here's the latest: there are {total} tasks on record. "
                f"You can see the full details and any pending approvals in the "
                f"Vance app.")
    except Exception:  # noqa: BLE001 — never crash the voice path
        return ("I can check task status, but I couldn't read it just now. "
                "The Vance app has the full picture.")


def _general_text_reply(message: str) -> str:
    """General text via the HONEST local path. `run_quick_text` returns real text
    ONLY when a local Ollama model is available; otherwise we speak an honest
    offline line. We NEVER fabricate model output."""
    try:
        from app.services.local_text import run_quick_text
        res = run_quick_text("summarize", message)
        if res.get("ok") and res.get("provider") == "ollama":
            txt = (res.get("text") or "").strip()
            if txt:
                return txt
        # Honest: no local model → reply model offline / needs setup.
        return _OFFLINE_LINE
    except Exception:  # noqa: BLE001 — honest offline fallback, never fabricate
        return _OFFLINE_LINE


def complete(messages: list[dict[str, Any]], *, user: str | None = None,
             phone: bool = False, session_id: str | None = None) -> dict[str, Any]:
    """Bridge a list of OpenAI-style messages to an HONEST assistant reply.

    Takes the LATEST user turn, classifies privacy + voice-safe policy, and
    returns the spoken assistant text plus content-free metadata. Never echoes
    secrets, never routes a secret to the cloud, never fabricates model text,
    never auto-approves, never executes a blocked class.
    """
    sess = _get_or_create(session_id, user, phone)
    latest = _latest_user_text(messages)

    # 1. Privacy classification — preserve privacy routing.
    try:
        priv = classify_privacy(latest, default_level=PrivacyLevel.NORMAL)
    except Exception:  # noqa: BLE001
        priv = None
    priv_level = priv.level.value if priv else "normal"

    if priv is not None and priv.secrets_detected:
        # Secret/credential — privacy-safe spoken line; NEVER echo, NEVER cloud.
        text = _SECRET_LINE
        return _result(text, sess, required_approval=False,
                       privacy_level=priv_level, provider="voice_gateway",
                       policy_reason="secret_detected_privacy_safe")
    if priv is not None and priv.level == PrivacyLevel.HIGHLY_SENSITIVE:
        text = _PRIVACY_LOCAL_LINE
        return _result(text, sess, required_approval=False,
                       privacy_level=priv_level, provider="voice_gateway",
                       policy_reason="highly_sensitive_local_only")

    # 2. Voice-safe policy (reuses payment/risk/privacy).
    policy = classify_voice_action(latest)
    if policy["blocked"]:
        text = _REFUSAL_LINE
        return _result(text, sess, required_approval=False,
                       privacy_level=priv_level, provider="voice_gateway",
                       policy_reason=policy["reason"],
                       blocked_class=policy["blocked_class"])
    if policy["requires_approval"]:
        # Note it in the app — do NOT auto-approve. Record a content-free
        # draft-first task marker (best effort; never blocks the reply).
        sess.required_approval = True
        _maybe_record_draft_task(sess, policy["reason"])
        text = _APPROVAL_LINE
        return _result(text, sess, required_approval=True,
                       privacy_level=priv_level, provider="voice_gateway",
                       policy_reason=policy["reason"])

    # 3. Allowed → honest reply. Try cheap real status data, else general text.
    status_reply = _answer_status_question(latest)
    if status_reply is not None:
        return _result(status_reply, sess, required_approval=False,
                       privacy_level=priv_level, provider="vance_status",
                       policy_reason=policy["reason"])

    reply = _general_text_reply(latest)
    provider = "ollama" if reply not in (_OFFLINE_LINE,) else "offline_honest"
    return _result(reply, sess, required_approval=False,
                   privacy_level=priv_level, provider=provider,
                   policy_reason=policy["reason"])


def _latest_user_text(messages: list[dict[str, Any]]) -> str:
    if not messages:
        return ""
    for m in reversed(messages):
        if (m or {}).get("role") == "user":
            return str((m or {}).get("content") or "")
    # No explicit user role — fall back to the last message's content.
    return str((messages[-1] or {}).get("content") or "")


def _maybe_record_draft_task(sess: _VoiceSession, reason: str) -> None:
    """Record a content-free marker that an approval-required item was noted via
    voice. Best-effort; never raises, never stores transcript text."""
    try:
        marker = f"voice-approval-{uuid.uuid4().hex[:8]}"
        sess.tasks_created.append(marker)
    except Exception:  # noqa: BLE001
        pass


def _result(text: str, sess: _VoiceSession, *, required_approval: bool,
            privacy_level: str, provider: str, policy_reason: str,
            blocked_class: str | None = None) -> dict[str, Any]:
    # Belt-and-suspenders: the spoken text is a fixed line or real model output;
    # redact defensively so a secret can never leak even if a future path slips.
    safe_text = secret_redactor.redact(text or "")
    return {
        "text": safe_text,
        "session": sess.public(),
        "required_approval": bool(required_approval),
        "privacy_level": privacy_level,
        "provider": provider,
        "policy_reason": policy_reason,
        "blocked_class": blocked_class,
    }


# ── Diagnostics (content-free) ────────────────────────────────────────────────

def status() -> dict[str, Any]:
    """Diagnostics — counts/flags only, no content, no secrets."""
    from app.config import (
        api_server_enabled,
        api_server_external_url,
        api_server_key_configured,
        voice_gateway_enabled,
    )

    with _LOCK:
        sessions = list(_SESSIONS.values())
    enabled = voice_gateway_enabled()
    api_enabled = api_server_enabled()
    auth_configured = api_server_key_configured()
    external_url_configured = api_server_external_url() is not None
    return {
        "enabled": bool(enabled),
        "api_server_enabled": bool(api_enabled),
        "auth_configured": bool(auth_configured),  # presence ONLY — never value
        "external_url_configured": bool(external_url_configured),
        "elevenlabs_ready": bool(enabled and auth_configured and external_url_configured),
        "ngrok_required": True,
        "phone_number_configured": False,
        "active_sessions": len(sessions),
        "sessions_with_approval": sum(1 for s in sessions if s.required_approval),
        "tools_executed_via_voice": False,  # v1 — tools never run over voice
        "voice_safe_policy": {"allowed": list(ALLOWED_CLASSES),
                              "blocked": list(BLOCKED_CLASSES)},
        "secrets_exposed": False,
    }


def readiness_item() -> dict[str, Any]:
    """Readiness `_item` (interfaces category) — ready/warn/blocked + hint."""
    from app.services.readiness import _item
    from app.config import (
        api_server_external_url,
        api_server_key_configured,
        voice_gateway_enabled,
    )

    hint = ("Enable VANCE_API_SERVER_ENABLED + set VANCE_API_SERVER_KEY, expose "
            "via a public HTTPS URL (ngrok) to connect ElevenLabs.")
    if not voice_gateway_enabled():
        return _item("voice_gateway", "Voice gateway (ElevenLabs Custom LLM)",
                     "interfaces", "warn", "off (voice gateway disabled)", hint)
    if not api_server_key_configured():
        return _item("voice_gateway", "Voice gateway (ElevenLabs Custom LLM)",
                     "interfaces", "warn",
                     "enabled but VANCE_API_SERVER_KEY not set", hint)
    if api_server_external_url() is None:
        return _item("voice_gateway", "Voice gateway (ElevenLabs Custom LLM)",
                     "interfaces", "warn",
                     "enabled + keyed but no public HTTPS URL configured", hint)
    return _item("voice_gateway", "Voice gateway (ElevenLabs Custom LLM)",
                 "interfaces", "ready",
                 "enabled · keyed · public URL configured", "")
