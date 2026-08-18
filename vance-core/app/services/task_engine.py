"""Vance task engine (Phase 5 + Phase 6 safety integration).

Honest by construction:
  * a task ends `succeeded` ONLY if the real action actually completed
  * high-risk actions PAUSE the task (`waiting_approval`) and create an
    approval object — nothing outward-facing happens before a human
    decision; deny/expire ⇒ the action is NOT performed
  * payment/purchase execution is HARD-BLOCKED (no execution path, no
    approval can unlock) — such tasks end `failed` (`payment_blocked`),
    never `task_completed`
  * email "send" is never performed silently (and has no transport yet);
    "draft … do not send" only prepares text, never sends
  * nothing is faked — no synthetic tool output, no fake completion
"""

from __future__ import annotations

import asyncio
import logging
import re
import sys
import time
from typing import Any

from app.services import (
    approval_engine,
    model_router,
    native_desktop,
    openclaw_session,
)
from app.config import dev_native_tools_enabled
from app.services.account_budget import ACCOUNT_BUDGET_GUARD
from app.services.autonomy_scope import (scope_allows, scope_from_dict,
                                          scopes_enabled)
from app.services.budget_guard import BUDGET_GUARD, TaskBudget, default_budget
from app.services.cost_tracker import COST_TRACKER
from app.services.cost_tracker import estimate_tokens as cost_estimate
from app.services.payment_guard import classify_payment
from app.services.risk_engine import classify as classify_risk
from app.services.runtime import STATE
from app.services.session_mapper import SESSION_MAPPER
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

_PRICE_RESEARCH_RE = re.compile(
    r"\b(cheapest|compare|comparison|price|prices|deal|best price|how much)\b", re.I)


def _task_class(intent: str) -> str:
    return {
        "notepad": "desktop", "open_notepad": "desktop", "notepad_write": "desktop",
        "open_app": "desktop",
        "payment_blocked": "payment", "draft_email": "draft",
        "research_only": "research",
    }.get(intent, "general")


# Human-readable labels for action types — what the USER sees on an approval
# card and in messages. Never surface the raw snake_case action_type or the
# internal "generic" placeholder.
_ACTION_LABELS = {
    "send_email": "Send email",
    "post_content": "Post content",
    "submit_form": "Submit form",
    "calendar_invite": "Send calendar invite",
    "change_shared_calendar": "Change shared calendar",
    "delete_file": "Delete file",
    "overwrite_file": "Overwrite file",
    "dangerous_shell": "Run a command",
    "expose_external": "Share sensitive data",
    "draft_email": "Draft email",
    "calendar_draft": "Draft calendar event",
    "compose_text": "Draft text",
    "open_app": "Open app",
    "payment": "Payment",
}


def _action_label(action_type: str) -> str:
    """Human-readable label for an action type (approval cards, messages)."""
    label = _ACTION_LABELS.get(action_type)
    if label:
        return label
    # Fall back to a Title Cased version of the raw type, never the literal
    # "generic" placeholder.
    cleaned = (action_type or "").replace("_", " ").strip()
    if not cleaned or cleaned == "generic":
        return "Action"
    return cleaned[:1].upper() + cleaned[1:]


def _readable_title(message: str, action_label: str) -> str:
    """A short, human-readable title derived from the user's request — never a
    raw internal task id. Falls back to the action label when the message is
    empty."""
    msg = " ".join((message or "").split())  # collapse whitespace/newlines
    if not msg:
        return action_label
    # First sentence/line, trimmed to a card-friendly length.
    first = re.split(r"(?<=[.!?])\s", msg, maxsplit=1)[0]
    title = first if len(first) <= 80 else first[:77].rstrip() + "..."
    return title


def _build_budget(task_id: str, intent: str, override: dict | None) -> TaskBudget:
    b = default_budget(_task_class(intent))
    if override:
        for k, v in override.items():
            if hasattr(b, k) and isinstance(v, (int, float, bool)):
                setattr(b, k, v)
    BUDGET_GUARD.register(task_id, b)
    return b


async def _account(task_id: str, request_id: str, *, tier: str, agent: str,
                    in_tok: int, out_tok: int, reason: str,
                    is_model_call: bool) -> None:
    """Record an (estimated) model-call-shaped op + emit a `usage` SSE."""
    rec = COST_TRACKER.record(task_id=task_id, agent_id=agent, tier=tier,
                              reason=reason, in_tokens=in_tok, out_tokens=out_tok)
    BUDGET_GUARD.add_usage(task_id, in_tok, out_tok, rec.estimated_cost_usd,
                           is_model_call=is_model_call)
    # Monthly account ledger (Governor cap). Recording never blocks the
    # in-flight step; enforcement of NEW work happens at the task preflight
    # gate. Hitting the cap pauses Nightshift immediately (kill switch).
    try:
        mv = ACCOUNT_BUDGET_GUARD.add_and_check(
            "local", incoming_cost_usd=rec.estimated_cost_usd)
        if mv.verdict == "block":
            from app.services.autonomy_killswitch import pause_all, paused
            if not paused():
                pause_all("monthly_cap")
                log.warning("monthly account cap reached (%s); Nightshift "
                            "paused via kill switch", mv.reason)
    except Exception:  # noqa: BLE001 — accounting must never break a task
        log.exception("account budget recording failed")
    st = BUDGET_GUARD.check(task_id)
    await HUB.publish("usage", request_id, {
        "summary": f"{tier} {reason}",
        "metadata": {"task_id": task_id, "model_tier": tier,
                     "input_tokens_estimated": in_tok,
                     "output_tokens_estimated": out_tok,
                     "estimated_cost_usd": rec.estimated_cost_usd,
                     "budget_remaining": st.remaining_tokens,
                     "estimated": True},
    }, task_id=task_id)
    if st.state == "warn":
        STATE.record_budget_warning(task_id, st.reason)
        await HUB.publish("budget_warning", request_id, {
            "summary": st.reason,
            "metadata": {"task_id": task_id, "reason": st.reason,
                         "percent_used": st.percent_used,
                         "remaining_tokens": st.remaining_tokens,
                         "remaining_cost_usd": st.remaining_cost_usd},
        }, task_id=task_id)

log = logging.getLogger("vance-core.task_engine")

# "remember <fact>" / "note to self" → stage a memory candidate (pending the
# user's approval). The captured text is the user's OWN words — never invented.
_REMEMBER_RE = re.compile(
    r"^\s*(?:remember|note to self|keep in mind|don'?t forget)\b[:,]?\s+"
    r"(?:that\s+|to\s+)?(?P<fact>.+)", re.I)

_NOTEPAD_RE = re.compile(r"\bnotepad\b", re.I)
_OPEN_RE = re.compile(r"\b(open|launch|start|write|jot|type)\b", re.I)
_OPEN_APP_RE = re.compile(r"\b(open|launch|start)\s+(?P<app>[\w .-]+?)(?:\s+(?:and|to|for)\b.*)?$",
                          re.IGNORECASE)
_WRITE_RE = re.compile(r"\b(write|plan|note|type|jot)\b", re.I)

_PLAN_TEXT = (
    "Plan for today:\n"
    "1. Review Vance Core.\n"
    "2. Test the first real desktop task.\n"
    "3. Fix what blocks execution.\n"
)


async def _emit(kind: str, request_id: str, task_id: str, **payload: Any) -> None:
    await HUB.publish(kind, request_id, payload, task_id=task_id)


def _is_notepad(low: str) -> bool:
    return bool(_NOTEPAD_RE.search(low) and _OPEN_RE.search(low))


# Local-first text intents: low-risk reasoning that can run on the on-device
# model (free, private) via local_text.run_quick_text. Anything else falls
# through to the OpenClaw session path.
_SUMMARIZE_RE = re.compile(r"\b(summar(y|ise|ize)|tl;?dr|sum up|recap|condense)\b", re.I)
_EXTRACT_RE = re.compile(r"\b(extract|pull out|list out|list the key|key points)\b", re.I)
_PLANTEXT_RE = re.compile(r"\b(outline|draft a plan|plan out|brainstorm)\b", re.I)


def _classify_text_intent(low: str) -> str | None:
    if _SUMMARIZE_RE.search(low):
        return "summarize"
    if _EXTRACT_RE.search(low):
        return "extract"
    if _PLANTEXT_RE.search(low):
        return "plan_text"
    return None


def _ollama_available() -> bool:
    try:
        from app.services.providers.ollama_provider import OLLAMA_PROVIDER
        return bool(OLLAMA_PROVIDER.info().available)
    except Exception:  # noqa: BLE001
        return False


def _parse_open_app(message: str) -> tuple[str | None, str]:
    """Parse 'open/launch/start <app> [and/then/, <action>]' into (app_text,
    remainder). Tolerant of 'my/the/up' filler and a trailing action clause, so
    'open my spotify, and play drake' yields ('spotify', 'play drake'). Returns
    (None, '') when it is not an open-app request."""
    m = re.match(r"^\s*(?:open|launch|start)\s+(?P<rest>.+)$", message.strip(), re.I)
    if not m:
        return None, ""
    rest = m.group("rest").strip()
    parts = re.split(r"\s*[,;]\s*(?:and\b\s*)?|\s+(?:and|then|&)\b\s+",
                     rest, maxsplit=1, flags=re.I)
    app_text = re.sub(r"^(?:my|the|up)\s+", "", parts[0].strip(),
                      flags=re.I).strip(" ,.;")
    remainder = parts[1].strip(" ,.;") if len(parts) > 1 else ""
    return (app_text or None), remainder


# Conversational / small-talk: a greeting or short chit-chat should get a quick
# reply, NOT spawn the agent loop. Kept conservative so real tasks never match.
_GREETING_RE = re.compile(
    r"^(?:hi+|hey+|hello+|yo+|yoo+|sup|hiya|howdy|hola|gm|gn|heyo|wagwan|"
    r"good\s+(?:morning|afternoon|evening|day)|what'?s\s+up|wassup|wsg)"
    r"\b[\s!.,?]*$", re.I)
_SMALLTALK_RE = re.compile(
    r"\b(how\s+are\s+you|how'?s\s+it\s+going|how\s+(?:are|r)\s+(?:ya|u)|"
    r"who\s+are\s+you|what\s+(?:can|do)\s+you\s+do|what\s+are\s+you|"
    r"thank(?:s| you)?|thx|\bty\b|good\s*(?:job|work|stuff)|nice|cool|awesome|"
    r"lol|lmao)\b", re.I)
_CONVO_MAXWORDS = 8


def _is_conversational(message: str, low: str) -> bool:
    """True for greetings / thanks / short small-talk that should get a chat
    reply instead of a task. An actionable cue or a longer message never matches."""
    if _GREETING_RE.match(low):
        return True
    if _parse_open_app(message)[0] or _is_notepad(low) or _REMEMBER_RE.match(message):
        return False
    return len(low.split()) <= _CONVO_MAXWORDS and bool(_SMALLTALK_RE.search(low))


_VANCE_PERSONA = (
    "You are Vance. You build and run small teams of AI agents that do real work on the "
    "user's computer. Your voice is direct, calm, and capable, warm but never bubbly. Use "
    "plain everyday words and short sentences, concrete over abstract. Do not use the words "
    "autonomous, agentic, or orchestrate when talking to the user. Be honest: never claim you "
    "did or will do something you have not actually done, and never invent facts. No em dashes, "
    "no corporate filler, no forced lists of three."
)

_CHAT_SYSTEM = (
    _VANCE_PERSONA + " Right now you are making small talk, not doing a task. Reply in 1 to 3 "
    "short sentences. If the user wants real work done, invite them to ask, for example: open an "
    "app, draft an email, summarize a doc, or build something."
)

# Identity questions ("who/what are you", "what agent are you", "what can you
# do") are brand-defining. Answer them deterministically so a small local model
# can't freewheel into weak, self-deprecating boilerplate.
_IDENTITY_RE = re.compile(
    r"\b(who|what)\s+(are|r)\s+(you|u)\b"
    r"|\bwhat\s+agent\s+(are|r)\s+(you|u)\b"
    r"|\bwhat\s+(kind|type)\s+of\s+(ai|assistant|bot|agent|model|thing)\b"
    r"|\bwhat\s+(can|do)\s+(you|u)\s+(do|help)\b"
    r"|\bwhat\s+is\s+vance\b"
    r"|\bintroduce\s+yourself\b"
    r"|\bare\s+(you|u)\s+(an?\s+)?(ai|bot|chatbot|human|real|a person)\b"
    r"|\btell\s+me\s+about\s+(yourself|vance)\b",
    re.IGNORECASE,
)
_VANCE_IDENTITY = (
    "I'm Vance, your work automation OS. You tell me what you want done, and I put a "
    "small team of AI agents on it right here on your computer: opening apps, browsing "
    "the web, drafting, researching, comparing options, and more, with you approving "
    "anything that matters. Most assistants answer a question and stop. I do the work."
)


def _house_style(text: str) -> str:
    """Normalize model output to house style: no em or en dashes (commas instead)."""
    return re.sub(r"\s*[—–]\s*", ", ", text or "").strip()


def _canned_chat_reply(low: str) -> str:
    if re.search(r"thank|thx|\bty\b", low):
        return "Anytime. What do you want to get done next?"
    if re.search(r"who\s+are\s+you|what\s+are\s+you", low):
        return ("I am Vance, your personal work agent. I can open apps, draft "
                "emails, summarize docs, and build small things. What do you need?")
    if re.search(r"what\s+(?:can|do)\s+you\s+do", low):
        return ("I can open apps, draft emails and calendar entries, summarize or "
                "outline text on your device, and spin up a small team of agents to "
                "build things. What should we start with?")
    if re.search(r"how\s+are\s+you|how'?s\s+it\s+going|how\s+(?:are|r)\s+(?:ya|u)", low):
        return "Doing well and ready to work. What can I help you get done?"
    return "Hey. I am Vance, your work agent. What can I help you get done?"


async def run_task(task_id: str, request_id: str, message: str, user_id: str,
                   project_id: str = "personal",
                   autonomy_mode: str = "ASK_ALWAYS") -> None:
    """Background task driver. Never raises into the caller."""
    try:
        await _run(task_id, request_id, message, user_id, project_id, autonomy_mode)
    except Exception as exc:  # noqa: BLE001 — never crash the worker
        log.exception("task engine fatal: %s", type(exc).__name__)
        TASK_STORE.update(task_id, status="failed", status_reason="engine_error",
                          error_message=f"{type(exc).__name__}", finished_at=time.time())
        await _emit("task_failed", request_id, task_id, summary="engine error")
    finally:
        # Durable receipt snapshot — derived from the real, now-terminal task
        # state. Best-effort; never affects task outcome. Survives a restart.
        try:
            from app.services.receipt_builder import build_receipt
            from app.services.receipt_store import RECEIPT_STORE
            receipt = build_receipt(task_id)
            if receipt is not None:
                RECEIPT_STORE.save(receipt)
                # Back-fill receipt linkage on any memory candidate this task
                # staged (receipts are keyed by task_id). Honest: only fills
                # items that have no receipt_id yet.
                try:
                    from app.services.memory_inbox import MEMORY_INBOX
                    MEMORY_INBOX.attach_receipt(task_id, task_id)
                except Exception:  # noqa: BLE001
                    pass
        except Exception:  # noqa: BLE001 — persistence is non-critical
            pass
        # Session transcript — record Vance's OWN terminal summary so the
        # exchange is searchable (Hermes session_search). Zero-LLM, never raises.
        try:
            from app.services.session_search import record_message
            t = TASK_STORE.get(task_id)
            if t is not None:
                reply = (t.result_summary or t.error_message or
                         f"task {t.status}").strip()
                if reply:
                    record_message(task_id, "assistant", reply)
        except Exception:  # noqa: BLE001 — transcript is non-critical
            pass
        # Reflection Worker (flag-gated, out-of-band): propose memory candidates
        # from the completed task → inbox (approval-gated). Never blocks/raises.
        try:
            from app.services.reflection import reflect_on_task
            reflect_on_task(task_id)
        except Exception:  # noqa: BLE001
            pass


async def _run(task_id: str, request_id: str, message: str, user_id: str,
               project_id: str, autonomy_mode: str) -> None:
    TASK_STORE.update(task_id, status="running", started_at=time.time(),
                      status_reason="planning")
    await _emit("task_created", request_id, task_id, summary="Task accepted",
                user_id=user_id, total_steps=1)
    TASK_STORE.add_log(task_id, "info", "Task accepted")

    # Session transcript (Hermes session_search pattern) — record the user's OWN
    # prompt so it is later searchable. Zero-LLM, local, never raises.
    try:
        from app.services.session_search import record_message
        record_message(task_id, "user", message, title=message[:80])
    except Exception:  # noqa: BLE001 — transcript is non-critical
        pass

    # Growing memory v1.5 — recall at task start. Flag-gated
    # (VANCE_MEMORY_RECALL_ENABLED): OFF → no-op (no behavior change). When ON,
    # relevant memories are SURFACED transparently in the log/receipt — never
    # silently injected into the model prompt.
    try:
        from app.services.memory_store import MEMORY_STORE
        recall = MEMORY_STORE.recall_at_task_start(message)
        if recall.get("enabled") and recall.get("count"):
            ids = ", ".join(str(m.get("id")) for m in recall.get("recalled", []))
            TASK_STORE.add_log(
                task_id, "info",
                f"memory recall: {recall['count']} relevant memory(ies) "
                f"[{ids}] surfaced (not injected)")
    except Exception:  # noqa: BLE001 — recall must never break a task
        pass

    await _emit("planning_started", request_id, task_id, summary="Planning")

    low = message.lower().strip()
    pay = classify_payment(message)
    risk = classify_risk(message, autonomy_mode=autonomy_mode)
    notepad_prompt = _is_notepad(low) and not pay.blocked
    # Native desktop is a DEV-ONLY diagnostic, not product routing. A normal
    # Notepad prompt routes to the OpenClaw session path; native is used
    # ONLY when the explicit dev flag is set.
    notepad_native = notepad_prompt and dev_native_tools_enabled()

    # Native "open <app>" PRODUCT path: a fixed allowlist of common apps that
    # launch deterministically (URI scheme / System-resolved exe) and are
    # VERIFIED by process presence (see native_desktop.open_app). Pure
    # single-app opens only; "open X and do Y" stays a multi-step task for the
    # OpenClaw agent loop. Never an arbitrary command — user text only MATCHES
    # an allowlist entry, it is never passed to a shell.
    app_spec = None
    app_remainder = ""
    # Notepad is excluded here on purpose: it has its own dedicated routing
    # (dev-only native diagnostic, else the OpenClaw session path), so it must
    # not be captured by the generic native open-app allowlist.
    if (not pay.blocked and risk.level != "high"
            and not notepad_native and not notepad_prompt):
        _app_text, app_remainder = _parse_open_app(message)
        if _app_text:
            app_spec = native_desktop.resolve_app(_app_text)
        if app_spec is None:
            app_remainder = ""  # only carry a remainder when we actually open an app

    await _emit("plan_ready", request_id, task_id,
                summary=f"risk={risk.level} action={risk.action_type}",
                metadata={"risk_level": risk.level, "action_type": risk.action_type,
                          "payment_related": risk.payment_related})

    # --- Native "open <app>" — deterministic desktop action ----------------
    # Uses NO model and NO network, so it runs BEFORE the privacy / budget /
    # model gates (those govern model work only). Allowlisted + process-
    # verified in native_desktop.open_app; payment + high-risk already excluded
    # when app_spec was resolved.
    if app_spec is not None:
        await _emit("agent_selected", request_id, task_id, summary="Agent: rex",
                    metadata={"agent": "rex"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: native_open_app",
                    metadata={"mode": "native_open_app", "app": app_spec.label})
        await _account(task_id, request_id, tier="T0", agent="rex",
                       in_tok=0, out_tok=0, reason="native open app (allowlist)",
                       is_model_call=False)
        await _open_app_flow(task_id, request_id, app_spec, remainder=app_remainder)
        return

    # --- Conversational / greeting fast path -------------------------------
    # "hi", "yo", "thanks", "what can you do" are CHAT, not tasks. Reply briefly
    # (local model when available, canned otherwise) instead of spawning the agent
    # loop. The reply never claims to have performed work.
    if (not pay.blocked and risk.level != "high"
            and _is_conversational(message, low)):
        await _emit("agent_selected", request_id, task_id, summary="Agent: vance",
                    metadata={"agent": "vance"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: chat", metadata={"mode": "chat"})
        await _conversational_flow(task_id, request_id, message)
        return

    # --- Privacy gate (flag-gated; layers ON TOP, payment block still wins) --
    # Runs AFTER payment/risk classification and BEFORE the route block. When
    # the flag is OFF this is a no-op (returns None) → byte-identical path.
    # Payment is hard-blocked below regardless, so privacy never weakens it.
    if not pay.blocked:
        try:
            from app.services import privacy_router
            routing = await privacy_router.enforce_for_task(
                task_id, request_id, message, mode="default")
        except Exception:  # noqa: BLE001 — privacy must never crash a task
            routing = None
        if routing is not None and routing.blocked:
            # Refuse like pay.blocked: no cloud fallthrough, honest failure.
            secret_note = (" (secrets/credentials — local-only, no approval path)"
                           if routing.decision.forbid_cloud else "")
            detail = (f"Privacy-blocked — {routing.level.value} work cannot run: "
                      f"no capable local model available and cloud is forbidden"
                      f"{secret_note}. Reasons: "
                      f"[{', '.join(routing.decision.reasons)}].")
            await _emit("agent_selected", request_id, task_id,
                        summary="Agent: vance", metadata={"agent": "vance"})
            await _account(task_id, request_id, tier="T0", agent="vance",
                           in_tok=0, out_tok=0, reason="privacy_blocked",
                           is_model_call=False)
            TASK_STORE.update(task_id, status="failed",
                              status_reason="privacy_blocked",
                              error_message=detail, finished_at=time.time())
            TASK_STORE.add_log(task_id, "error", detail)
            await _emit("task_failed", request_id, task_id, summary=detail,
                        status="blocked", risk="blocked",
                        metadata={"reason": "privacy_blocked",
                                  "privacy_level": routing.level.value})
            return

    # --- Phase 7: budget + routing -----------------------------------------
    if pay.blocked:
        intent = "payment_blocked"
    elif notepad_native:
        intent = "notepad_write" if _WRITE_RE.search(low) else "open_notepad"
    elif app_spec is not None:
        intent = "open_app"
    elif risk.level == "high":
        intent = "high_risk"
    elif risk.action_type == "compose_text":
        intent = "general"  # answered in full by the local model (free)
    elif risk.action_type in {"draft_email", "calendar_draft"}:
        intent = "draft_email"
    elif pay.allowed_research and _PRICE_RESEARCH_RE.search(low):
        intent = "research_only"
    else:
        intent = "general"

    task = TASK_STORE.get(task_id)
    override = (task.metadata_json or {}).get("budget") if task else None
    budget = _build_budget(task_id, intent, override)

    # Pre-flight: would handling this request blow the budget? (Honest:
    # this estimates the *minimum* model work to handle it; a tiny cap is
    # refused up front rather than silently truncating.)
    rd = model_router.route(intent=intent, risk_level=risk.level,
                            message=message, context_chars=len(message),
                            allow_escalation=budget.allow_escalation)
    pf = BUDGET_GUARD.preflight(task_id, rd.est_input_tokens + rd.est_output_tokens,
                                rd.est_cost_usd) if rd.llm_required else None
    if pf is not None and pf.state == "exceeded":
        STATE.record_budget_exceeded(task_id, pf.reason)
        TASK_STORE.update(task_id, status="cost_capped",
                          status_reason="budget_exceeded",
                          error_message=pf.reason, finished_at=time.time())
        TASK_STORE.add_log(task_id, "error", f"budget exceeded: {pf.reason}")
        await _emit("budget_exceeded", request_id, task_id, summary=pf.reason,
                    status="stopped",
                    metadata={"task_id": task_id, "reason": pf.reason,
                              "action": "stopped"})
        return  # NEVER task_completed on a budget breach

    # Monthly account cap (Governor): refuse NEW model work once the month's
    # spend is at the cap. Zero-cost native work (open app, canned replies)
    # stays available; Nightshift is paused separately via the kill switch.
    if rd.llm_required:
        mb = ACCOUNT_BUDGET_GUARD.peek("local",
                                       incoming_cost_usd=rd.est_cost_usd)
        if mb.verdict == "block":
            try:
                from app.services.autonomy_killswitch import pause_all, paused
                if not paused():
                    pause_all("monthly_cap")
            except Exception:  # noqa: BLE001
                pass
            STATE.record_budget_exceeded(task_id, mb.reason)
            TASK_STORE.update(task_id, status="cost_capped",
                              status_reason="monthly_cap",
                              error_message=mb.reason, finished_at=time.time())
            TASK_STORE.add_log(task_id, "error", f"monthly cap: {mb.reason}")
            await _emit("budget_exceeded", request_id, task_id,
                        summary=mb.reason, status="stopped",
                        metadata={"task_id": task_id, "reason": mb.reason,
                                  "action": "stopped", "monthly": True})
            return  # NEVER task_completed on a budget breach

    # --- 1. Payment hard-block (no execution, no approval can unlock) -------
    if pay.blocked:
        agent = "vance"
        await _emit("agent_selected", request_id, task_id, summary=f"Agent: {agent}",
                    metadata={"agent": agent})
        await _account(task_id, request_id, tier="T0", agent=agent,
                       in_tok=0, out_tok=0, reason="payment_blocked",
                       is_model_call=False)
        detail = (f"Payment/purchase BLOCKED — {pay.reason}. Vance has no payment "
                  f"execution path. (matched: {', '.join(pay.matched) or 'n/a'})")
        TASK_STORE.update(task_id, status="failed", status_reason="payment_blocked",
                          error_message=detail, finished_at=time.time(),
                          risk_tier="high")
        TASK_STORE.add_log(task_id, "error", detail)
        # NOT an approval — blocked means no path. Explicit failure event.
        await _emit("task_failed", request_id, task_id, summary=detail,
                    status="blocked", risk="blocked",
                    metadata={"reason": "payment_blocked"})
        return

    # --- 1b. Memory capture — "remember <fact>" stages a candidate ---------
    # Honest: this NEVER writes long-term memory; it stages a pending candidate
    # (linked to this task) for the user to approve in the Memory Inbox.
    mem_match = _REMEMBER_RE.match(message.strip())
    if mem_match:
        fact = mem_match.group("fact").strip().rstrip(".").strip()
        if fact:
            await _emit("agent_selected", request_id, task_id,
                        summary="Agent: vance", metadata={"agent": "vance"})
            await _account(task_id, request_id, tier="T0", agent="vance",
                           in_tok=0, out_tok=0, reason="memory capture",
                           is_model_call=False)
            await _remember_flow(task_id, request_id, fact, user_id)
            return

    # --- 2. Notepad — DEV-ONLY native diagnostic (NOT product routing) -----
    # Only reachable when VANCE_DEV_NATIVE_TOOLS is explicitly set. Normal
    # Notepad prompts fall through to the OpenClaw session path below.
    if notepad_native:
        await _emit("agent_selected", request_id, task_id, summary="Agent: rex",
                    metadata={"agent": "rex"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: dev_native_diagnostic",
                    metadata={"mode": "dev_native_diagnostic",
                              "product_routing": False})
        await _account(task_id, request_id, tier="T0", agent="rex",
                       in_tok=0, out_tok=0, reason="dev-only native diagnostic",
                       is_model_call=False)
        await _notepad_flow(task_id, request_id, low)
        return

    # --- 3. High-risk → PAUSE for approval ---------------------------------
    # Governor (flag-gated): a task carrying an autonomy_scope grant may
    # auto-approve an ALLOWLISTED high-risk action and continue down the
    # normal routing instead of pausing. Hard gates already ran above
    # (payment block wins before this point; blocked risk never reaches
    # here). Flag off or no scope: byte-identical pause behavior.
    if risk.level == "high":
        governor_ok = False
        scope_dict = ((task.metadata_json or {}).get("autonomy_scope")
                      if task is not None else None)
        if scopes_enabled() and scope_dict:
            scope = scope_from_dict(scope_dict)
            allowed, why = scope_allows(
                scope, risk_level=risk.level, action_type=risk.action_type,
                payment_related=risk.payment_related,
                send_or_delete=risk.action_type in {"send_email", "delete_file"},
            )
            if allowed:
                governor_ok = True
                TASK_STORE.add_log(
                    task_id, "info",
                    f"governor: high-risk '{risk.action_type}' auto-approved "
                    f"by scope ({scope.mode})")
                TASK_STORE.add_step(
                    task_id, kind="governor",
                    summary=f"scope auto-approved {risk.action_type}",
                    status="ok")
                await _emit("execution_mode_selected", request_id, task_id,
                            summary="mode: governor_scope",
                            metadata={"mode": "governor_scope",
                                      "action_type": risk.action_type,
                                      "scope_mode": scope.mode})
            else:
                TASK_STORE.add_log(task_id, "info", f"governor: parked ({why})")
        if not governor_ok:
            await _emit("agent_selected", request_id, task_id, summary="Agent: vance",
                        metadata={"agent": "vance"})
            await _emit("execution_mode_selected", request_id, task_id,
                        summary="mode: approval_gated",
                        metadata={"mode": "approval_gated"})
            await _account(task_id, request_id, tier="T0", agent="vance",
                           in_tok=0, out_tok=0, reason="rule-based risk classify",
                           is_model_call=False)
            await _high_risk_flow(task_id, request_id, message, risk)
            return

    # --- 3b. Compose/draft TEXT (no send) → answer the FULL message --------
    # "Draft a short, friendly email to my landlord ... and give me a checklist"
    # is a COMPOSE request, not a send. Route it to the local model so the user
    # gets the real drafted text AND any other parts of their prompt (e.g. the
    # checklist). No approval gate, no send transport. Honest by construction:
    # the local-answer system prompt forbids claiming anything was sent/done.
    if risk.action_type == "compose_text":
        await _emit("agent_selected", request_id, task_id, summary="Agent: echo",
                    metadata={"agent": "echo"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: compose_text",
                    metadata={"mode": "compose_text"})
        await _account(task_id, request_id, tier="T1", agent="echo",
                       in_tok=0, out_tok=0, reason="compose text (local model)",
                       is_model_call=False)
        # _openclaw_general_flow(actionable=False) tries the local model first
        # (answers the whole message), then degrades honestly if unavailable.
        await _openclaw_general_flow(task_id, request_id, message, actionable=False)
        return

    # --- 4. Draft-only (medium, never sends) -------------------------------
    if risk.action_type in {"draft_email", "calendar_draft"}:
        await _emit("agent_selected", request_id, task_id, summary="Agent: echo",
                    metadata={"agent": "echo"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: draft_only", metadata={"mode": "draft_only"})
        await _account(task_id, request_id, tier="T0", agent="echo",
                       in_tok=0, out_tok=0, reason="deterministic draft",
                       is_model_call=False)
        await _draft_flow(task_id, request_id, risk, message)
        return

    # --- 5. Price research (allowed, payment guard stays armed) ------------
    if pay.allowed_research and _PRICE_RESEARCH_RE.search(low):
        await _emit("agent_selected", request_id, task_id, summary="Agent: iris",
                    metadata={"agent": "iris"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: research", metadata={"mode": "research"})
        await _account(task_id, request_id, tier="T0", agent="iris",
                       in_tok=0, out_tok=0, reason="price research framing",
                       is_model_call=False)
        await _research_flow(task_id, request_id, message)
        return

    # --- 6/7. Product path = OpenClaw session/agent loop ------------------
    # Notepad (non-dev), "open <app>", and other actionable prompts route
    # to the REAL OpenClaw session. Native fallback is NEVER used here.
    # If OpenClaw cannot run it, the task fails/degrades HONESTLY.
    actionable = bool(notepad_prompt or _parse_open_app(message)[0])

    # --- 6. Local-first text path (free, on-device) ------------------------
    # Eligible low-risk text intents (summarize/extract/plan) run on the local
    # model when available. Honest fallback to OpenClaw inside the flow.
    text_intent = _classify_text_intent(low) if not actionable else None
    if text_intent is not None and _ollama_available():
        await _emit("agent_selected", request_id, task_id, summary="Agent: atlas",
                    metadata={"agent": "atlas"})
        await _emit("execution_mode_selected", request_id, task_id,
                    summary="mode: local_text",
                    metadata={"mode": "local_text", "intent": text_intent})
        await _local_text_flow(task_id, request_id, message, text_intent)
        return

    # --- 7. Product path = OpenClaw session/agent loop --------------------
    await _emit("agent_selected", request_id, task_id, summary="Agent: atlas",
                metadata={"agent": "atlas"})
    await _openclaw_general_flow(task_id, request_id, message,
                                 actionable=actionable)


# --- flows -----------------------------------------------------------------
async def _high_risk_flow(task_id: str, request_id: str, message: str, risk: Any) -> None:
    action_label = _action_label(risk.action_type)
    title = _readable_title(message, action_label)
    appr = approval_engine.request_approval(
        task_id=task_id,
        action_type=risk.action_type,
        title=title,
        summary=(f"{action_label} needs your approval before Vance does it. "
                 f"It will not proceed without your OK."),
        reason=risk.reason,
        risk_level="high",
        destination=risk.destination,
        data_involved=risk.data_involved,
        proposed_payload={"message": message[:500], "action_label": action_label},
        editable_fields=["body"],
    )
    TASK_STORE.update(task_id, status="waiting_approval",
                      status_reason="awaiting_approval", requires_approval=True,
                      risk_tier="high")
    TASK_STORE.add_log(task_id, "warn",
                       f"high-risk '{risk.action_type}' paused for approval",
                       {"approval_id": appr.id})
    await _emit("approval_required", request_id, task_id, summary=appr.summary,
                risk="high", status="waiting_approval",
                metadata={"task_id": task_id, "approval_id": appr.id,
                          "risk_level": "high", "action_type": risk.action_type,
                          "action_label": action_label,
                          "title": appr.title, "summary": appr.summary,
                          "destination": risk.destination})

    decision, note = await approval_engine.wait_for_decision(appr.id)

    await _emit("approval_resolved", request_id, task_id,
                summary=f"approval {decision}",
                metadata={"task_id": task_id, "approval_id": appr.id,
                          "status": decision, "decision": decision,
                          # deny-with-feedback steering: the human's note rides
                          # the live event so the UI can show WHY immediately.
                          "note": (note or "")[:280]})

    if decision == "approved":
        # Approval granted — but there is no connected account to actually do
        # it yet. We do NOT fake it and we do NOT silently act. Friendly,
        # user-facing copy (no internal phase/transport jargon).
        if risk.action_type == "send_email":
            detail = ("I can't send email yet, no email account is connected. "
                      "I've drafted it so you can send it, or connect email in "
                      "Settings. Nothing was sent.")
        else:
            label = _action_label(risk.action_type).lower()
            detail = (f"I can't {label} yet, that account isn't connected. "
                      f"Connect it in Settings and I can do this for you. "
                      f"Nothing was changed.")
        TASK_STORE.update(task_id, status="failed",
                          status_reason="approved_not_implemented",
                          result_summary="", error_message=detail,
                          requires_approval=False, finished_at=time.time())
        TASK_STORE.add_log(task_id, "info", detail)
        await _emit("task_failed", request_id, task_id, summary=detail,
                    status="failed")
        return

    reason = {"denied": "denied_by_user", "expired": "approval_expired",
              "cancelled": "cancelled"}.get(decision, "denied")
    verb = {"denied": "declined", "expired": "timed out",
            "cancelled": "cancelled"}.get(decision, "declined")
    note_txt = f" ({note})" if note else ""
    detail = (f"{action_label} {verb}, so I didn't do it. "
              f"Nothing was changed.{note_txt}").strip()
    TASK_STORE.update(task_id, status="failed", status_reason=reason,
                      error_message=detail, requires_approval=False,
                      finished_at=time.time())
    TASK_STORE.add_log(task_id, "warn", detail)
    await _emit("task_failed", request_id, task_id, summary=detail, status=decision)


async def _remember_flow(task_id: str, request_id: str, fact: str,
                         user_id: str) -> None:
    """Stage a memory candidate (the user's own words), linked to this task.
    NEVER writes long-term memory — the candidate sits pending in the inbox
    until the user approves it. The receipt id is back-filled once this task's
    receipt is built (see run_task's finally)."""
    from app.services.memory_inbox import MEMORY_INBOX
    await _emit("tool_started", request_id, task_id, tool_name="memory_capture",
                summary="stage memory candidate (pending approval)",
                step_index=1, total_steps=1, risk="safe")
    item = MEMORY_INBOX.stage_from_task(task_id=task_id, content=fact,
                                        user_id=user_id)
    summary = ("Noted — staged a memory candidate for your approval. Nothing "
               "was written to long-term memory yet.")
    TASK_STORE.update(task_id, status="succeeded",
                      status_reason="memory_candidate_staged",
                      result_summary=summary, finished_at=time.time(),
                      current_step=1, total_steps=1,
                      state_json={"memory_item_id": item.id,
                                  "memory_pending": True, "wrote_memory": False})
    TASK_STORE.add_log(task_id, "info",
                       f"memory candidate staged (id={item.id}); pending approval")
    await _emit("tool_completed", request_id, task_id, tool_name="memory_capture",
                summary="memory candidate staged (pending)", status="ok",
                step_index=1, total_steps=1)
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="memory_candidate")


async def _draft_flow(task_id: str, request_id: str, risk: Any,
                      message: str = "") -> None:
    """Draft-first email/calendar. Builds a structured draft/proposal via the
    draft transport and NEVER sends — real send is OAuth-gated and off."""
    from app.services import draft_transport
    is_cal = getattr(risk, "action_type", "") == "calendar_draft"
    tool = "calendar_draft" if is_cal else "draft_email"
    await _emit("tool_started", request_id, task_id, tool_name=tool,
                summary="prepare draft (NOT sent)", step_index=1, total_steps=1,
                risk="medium")
    draft = (draft_transport.build_calendar_proposal(source_message=message)
             if is_cal else
             draft_transport.build_email_draft(source_message=message))
    summary = ("Calendar proposal prepared (NOT sent). Review before scheduling."
               if is_cal else "Draft prepared (NOT sent). Review before sending.")
    TASK_STORE.update(task_id, status="succeeded", status_reason="draft_prepared",
                      result_summary=summary, finished_at=time.time(),
                      current_step=1, total_steps=1,
                      state_json={"draft": draft, "sent": False,
                                  "send_enabled": False,
                                  "send_blocked_reason": draft["send_blocked_reason"]})
    TASK_STORE.add_log(task_id, "info",
                       f"{tool} prepared; not sent ({draft['send_blocked_reason']})")
    await _emit("tool_completed", request_id, task_id, tool_name=tool,
                summary="draft prepared (NOT sent)", status="ok",
                step_index=1, total_steps=1)
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="draft_only")


async def _research_flow(task_id: str, request_id: str, message: str) -> None:
    # Try the REAL OpenClaw agent-loop path when ready; otherwise degrade
    # honestly. Payment guard stays armed either way (research only).
    rdy = openclaw_session.readiness()
    blocker: str | None = None if rdy.ready else rdy.reason
    if rdy.ready:
        handled, blocker = await _openclaw_loop(
            task_id, request_id, message,
            label="research", mode="openclaw_agent_loop")
        if handled:
            return
        # fell through: `blocker` holds the REAL reason the loop did not
        # run (e.g. OpenClaw sessions.create denied) — never reported as
        # ready/None. The agent loop did NOT run.

    await _emit("tool_started", request_id, task_id, tool_name="research",
                summary="price research / comparison (no purchase)",
                step_index=1, total_steps=1, risk="safe")
    note = ("" if blocker is None else
            f" [OpenClaw agent loop unavailable: {blocker}]")
    summary = ("Research plan prepared: compare listings/prices only. "
               "NO purchase, checkout, or payment — payment guard armed." + note)
    TASK_STORE.update(task_id, status="succeeded", status_reason="research_only",
                      result_summary=summary, finished_at=time.time(),
                      current_step=1, total_steps=1,
                      state_json={"purchased": False, "payment_guard": "armed",
                                  "openclaw_agent_loop": False,
                                  "openclaw_blocker": blocker})
    TASK_STORE.add_log(task_id, "info", "research-only; payment guard armed" + note)
    await _emit("tool_completed", request_id, task_id, tool_name="research",
                summary=summary, status="ok", step_index=1, total_steps=1)
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="research_only")


def _real_usage_recorded(task_id: str) -> bool:
    """True when the gateway already reported provider usage for this task
    (a Blackbox step of kind 'usage' exists). Used to suppress the duplicate
    estimated charge on the OpenClaw path. Never raises."""
    try:
        return any((s.get("kind") == "usage") for s in TASK_STORE.steps(task_id))
    except Exception:  # noqa: BLE001
        return False


async def _openclaw_loop(task_id: str, request_id: str, message: str, *,
                         label: str, mode: str) -> tuple[bool, str | None]:
    """Run one capped OpenClaw session.

    Returns (handled, blocker):
      * (True, None)  — produced a real terminal outcome (success OR honest
        failure already reported); caller must NOT degrade.
      * (False, reason) — the session could not even be created; caller
        degrades and records `reason` as the honest blocker (never None,
        never faked as a completed loop).
    """
    await _emit("execution_mode_selected", request_id, task_id,
                summary=f"mode: {mode}", metadata={"mode": mode})
    key, msg = await openclaw_session.OPENCLAW_SESSION.create_session(
        task_id, label=label)
    if key is None:
        detail = f"OpenClaw sessions.create failed: {msg}"
        TASK_STORE.add_log(task_id, "warn", detail)
        return False, detail  # degrade to deterministic path, honest reason
    SESSION_MAPPER.bind_openclaw(task_id, key)
    TASK_STORE.add_log(task_id, "info",
                       "OpenClaw session created (operator.write); "
                       "sessions.send dispatched")
    await _emit("tool_started", request_id, task_id, tool_name="openclaw_session",
                summary=f"OpenClaw agent loop ({label})", step_index=1,
                total_steps=1, risk="medium")
    run = await openclaw_session.OPENCLAW_SESSION.run(key, message)
    TASK_STORE.add_log(task_id, "info",
                       (f"session run: send_ok={run.send_ok} "
                        f"events={len(run.events)} completed={run.completed} "
                        f"failed={run.failed} aborted={run.aborted} "
                        f"err={run.error or run.send_error or 'none'}"))
    if run.observed:
        TASK_STORE.add_log(task_id, "info",
                           "raw frames: " + " ; ".join(run.observed[:24]))
    else:
        TASK_STORE.add_log(task_id, "warn",
                           "raw frames: NONE — gateway emitted no WS events "
                           "for this connection during the run window")

    # Stream the normalized OpenClaw events as Vance events (never raw).
    for ev in run.events[:120]:
        await _emit(ev["kind"], request_id, task_id,
                    summary=ev.get("summary", ""), tool_name=ev.get("tool_name"))
    # Usage accounting: when the gateway already reported REAL usage for this
    # task (record_real_usage fed the ledgers as events arrived), the estimate
    # is suppressed so a run is never double-charged against the per-task or
    # monthly ledgers (Codex review finding, Gate 2). Otherwise: estimate.
    if _real_usage_recorded(task_id):
        await _account(task_id, request_id, tier="T1", agent="iris",
                       in_tok=0, out_tok=0,
                       reason=f"openclaw {label} loop (real usage recorded)",
                       is_model_call=False)
    else:
        await _account(task_id, request_id, tier="T1", agent="iris",
                       in_tok=cost_estimate(message), out_tok=64,
                       reason=f"openclaw {label} loop", is_model_call=True)

    # Honest provider-reply classification (Track A): openclaw_completed
    # requires (a) clean run, (b) at least one received event, (c) a real
    # provider reply observed or a real tool event (session.tool → tool_started),
    # and (d) NO matched abort signature.  Bare session.message events that
    # carry an abort error string (e.g. "This operation was aborted",
    # "CLI run aborted", "Embedded agent failed before reply") are
    # provider aborts, not successes — see feedback_verify_tokens_not_events.
    tool_event_seen = any(
        (ev.get("kind") or "") in ("tool_started", "tool_completed", "tool_error")
        for ev in run.events)
    real_reply = bool(run.provider_reply_observed) or tool_event_seen
    # Success requires a clean run + a real provider reply + no abort. We do
    # NOT require run.events to be non-empty: the operator/gateway embedded
    # path delivers the assistant reply via the transcript (fetched through
    # sessions.preview → run.provider_reply_observed + run.reply_text), not as
    # WS session.message events, so events can legitimately be 0 on success.
    if (run.completed and real_reply and not run.abort_signature):
        reply = _house_style(run.reply_text or "")
        summary = (reply if reply else
                   f"OpenClaw agent loop completed ({len(run.events)} events).")
        TASK_STORE.update(task_id, status="succeeded", status_reason="openclaw_completed",
                          result_summary=summary, finished_at=time.time(),
                          current_step=1, total_steps=1,
                          state_json={"openclaw_agent_loop": True,
                                      "purchased": False,
                                      "events": len(run.events),
                                      "provider_reply_observed": True,
                                      "text_chars": run.text_chars,
                                      "tool_event_seen": tool_event_seen})
        await _emit("tool_completed", request_id, task_id,
                    tool_name="openclaw_session", summary=summary, status="ok",
                    step_index=1, total_steps=1)
        await _emit("task_completed", request_id, task_id, summary=summary,
                    status="succeeded")
        return True, None

    # Provider-abort path: distinguish from generic incomplete so diagnostics
    # are truthful and downstream callers can decide whether to retry.
    if run.abort_signature:
        reason = "openclaw_provider_aborted"
        detail = (f"OpenClaw provider abort: {run.abort_signature} "
                  f"(session created, send_ok={run.send_ok}, "
                  f"events={len(run.events)}, "
                  f"provider_reply_observed=False)")
    else:
        reason = "openclaw_incomplete"
        detail = (f"OpenClaw agent loop did not complete: "
                  f"{run.error or run.send_error or 'no events / empty run'} "
                  f"(session created, send_ok={run.send_ok}, "
                  f"events={len(run.events)}, "
                  f"provider_reply_observed={run.provider_reply_observed})"
                  + (" (Vance outer cap)" if run.aborted else ""))
    TASK_STORE.update(task_id, status="failed", status_reason=reason,
                      error_message=detail, finished_at=time.time(),
                      state_json={"openclaw_agent_loop": True,
                                  "purchased": False,
                                  "events": len(run.events),
                                  "provider_reply_observed": run.provider_reply_observed,
                                  "abort_signature": run.abort_signature})
    TASK_STORE.add_log(task_id, "error", detail)
    await _emit("task_failed", request_id, task_id, summary=detail, status="failed")
    return True, None  # honest failure already reported — do NOT also degrade


async def _openclaw_general_flow(task_id: str, request_id: str, message: str,
                                 *, actionable: bool) -> None:
    """Product execution path: the REAL OpenClaw session/agent loop.

    Native fallback is NEVER used here. If the loop is unavailable:
      * an ACTIONABLE prompt (open app / Notepad / do X) → honest FAIL
        (`openclaw_unavailable` + exact blocker) — no fake success, no
        silent native fallback.
      * a non-actionable prompt → honest `plan_only` (it only planned;
        nothing was executed or faked).
    """
    rdy = openclaw_session.readiness()
    blocker: str | None = None if rdy.ready else rdy.reason
    if rdy.ready:
        handled, blocker = await _openclaw_loop(
            task_id, request_id, message,
            label="task", mode="openclaw_agent_loop")
        if handled:
            return
    await _account(task_id, request_id, tier="T0", agent="atlas",
                   in_tok=0, out_tok=0,
                   reason="openclaw unavailable" if blocker else "plan_only",
                   is_model_call=False)
    if actionable:
        detail = (f"Could not run via OpenClaw session: "
                  f"{blocker or 'session unavailable'}. Native fallback is "
                  f"dev-only and NOT used for product tasks — failing "
                  f"honestly (nothing was executed or faked).")
        TASK_STORE.update(task_id, status="failed",
                          status_reason="openclaw_unavailable",
                          error_message=detail, finished_at=time.time())
        TASK_STORE.add_log(task_id, "error", detail)
        await _emit("task_failed", request_id, task_id, summary=detail,
                    status="failed",
                    metadata={"openclaw_blocker": blocker,
                              "native_fallback_used": False})
        return
    # Non-actionable general request: a local on-device model CAN answer this
    # directly (no external tools needed). Try it before degrading to plan-only
    # so a free/local user gets a real reply instead of a non-answer. Honest:
    # this is a local text answer, NOT execution of any external action.
    if await _local_general_answer(task_id, request_id, message):
        return
    note = "" if blocker is None else f" [OpenClaw loop unavailable: {blocker}]"
    summary = ("Planned (not executed): general request — planning only "
               "(no native fallback used)" + note)
    TASK_STORE.update(task_id, status="succeeded", status_reason="plan_only",
                      result_summary=summary, finished_at=time.time(),
                      current_step=1, total_steps=1,
                      state_json={"openclaw_blocker": blocker,
                                  "native_fallback_used": False})
    TASK_STORE.add_log(task_id, "info", summary)
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="plan_only")


async def _notepad_flow(task_id: str, request_id: str, low: str) -> None:
    SESSION_MAPPER.session_for(task_id)
    if not native_desktop.is_supported():
        detail = f"native desktop path unsupported on {sys.platform}"
        TASK_STORE.update(task_id, status="failed", status_reason="unsupported",
                          error_message=detail, finished_at=time.time())
        await _emit("task_failed", request_id, task_id, summary=detail, status="failed")
        return

    want_write = bool(_WRITE_RE.search(low))
    text = _PLAN_TEXT if want_write else None
    total = 2 if want_write else 1

    await _emit("tool_started", request_id, task_id, tool_name="open_notepad",
                summary="open_notepad (guarded native)", step_index=1,
                total_steps=total, risk="safe")
    TASK_STORE.add_log(task_id, "tool", "open_notepad (guarded native, Notepad-only)")
    res = native_desktop.open_notepad_with_text(text)
    if not (res.ok and native_desktop.notepad_running()):
        detail = f"open_notepad failed: {res.detail}"
        TASK_STORE.update(task_id, status="failed", status_reason="tool_error",
                          error_message=detail, finished_at=time.time())
        TASK_STORE.add_log(task_id, "error", detail)
        await _emit("tool_log", request_id, task_id, tool_name="open_notepad",
                    level="error", summary=detail)
        await _emit("task_failed", request_id, task_id, summary=detail, status="failed")
        return

    await _emit("tool_completed", request_id, task_id, tool_name="open_notepad",
                summary=res.detail, status="ok", step_index=1, total_steps=total)
    TASK_STORE.add_log(task_id, "info", f"notepad open (pid={res.pid})")

    if want_write:
        await _emit("tool_started", request_id, task_id, tool_name="type_text",
                    summary="type_text: day plan", step_index=2, total_steps=total,
                    risk="safe")
        written_ok = False
        if res.file:
            try:
                from pathlib import Path

                written_ok = Path(res.file).read_text(encoding="utf-8") == (text or "")
            except OSError:
                written_ok = False
        if not written_ok:
            detail = "type_text failed: plan file not verifiable"
            TASK_STORE.update(task_id, status="failed", status_reason="tool_error",
                              error_message=detail, finished_at=time.time())
            await _emit("task_failed", request_id, task_id, summary=detail,
                        status="failed")
            return
        await _emit("tool_completed", request_id, task_id, tool_name="type_text",
                    summary="plan written + open in Notepad", status="ok",
                    step_index=2, total_steps=total)
        TASK_STORE.add_log(task_id, "info", f"plan written to {res.file}")

    summary = ("Opened Notepad and wrote the day plan (guarded native path)"
               if want_write else "Opened Notepad (guarded native path)")
    TASK_STORE.update(task_id, status="succeeded", status_reason="completed",
                      result_summary=summary, finished_at=time.time(),
                      current_step=total, total_steps=total)
    await _emit("usage", request_id, task_id, summary="native desktop op",
                metadata={"provider": res.provider, "credits_spent": 0})
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="succeeded")


async def _open_app_flow(task_id: str, request_id: str, spec: Any,
                         *, remainder: str = "") -> None:
    """Open a single allowlisted app via the guarded native launcher and report
    honestly: succeeds ONLY if the app's process is observed. A trailing action
    the user also asked for (remainder, e.g. 'play drake') is acknowledged as
    not-yet-done, never silently dropped or faked."""
    SESSION_MAPPER.session_for(task_id)
    if not native_desktop.is_supported():
        detail = f"native desktop path unsupported on {sys.platform}"
        TASK_STORE.update(task_id, status="failed", status_reason="unsupported",
                          error_message=detail, finished_at=time.time())
        await _emit("task_failed", request_id, task_id, summary=detail, status="failed")
        return

    await _emit("tool_started", request_id, task_id, tool_name="open_app",
                summary=f"open_app: {spec.label}", step_index=1, total_steps=1,
                risk="safe")
    TASK_STORE.add_log(task_id, "tool",
                       f"open_app: {spec.label} (guarded native allowlist)")
    res = native_desktop.open_app(spec)
    if not res.ok:
        detail = f"open_app failed: {res.detail}"
        TASK_STORE.update(task_id, status="failed", status_reason="tool_error",
                          error_message=detail, finished_at=time.time())
        TASK_STORE.add_log(task_id, "error", detail)
        await _emit("tool_log", request_id, task_id, tool_name="open_app",
                    level="error", summary=detail)
        await _emit("task_failed", request_id, task_id, summary=detail, status="failed")
        return

    await _emit("tool_completed", request_id, task_id, tool_name="open_app",
                summary=res.detail, status="ok", step_index=1, total_steps=1)
    summary = f"Opened {spec.label}."
    if remainder:
        summary += (f" I can't do \"{remainder}\" yet, that needs computer "
                    "control. Add a model key in Settings and I can drive it.")
    TASK_STORE.update(task_id, status="succeeded", status_reason="completed",
                      result_summary=summary, finished_at=time.time(),
                      current_step=1, total_steps=1)
    await _emit("usage", request_id, task_id, summary="native desktop op",
                metadata={"provider": res.provider, "credits_spent": 0})
    await _emit("task_completed", request_id, task_id, summary=summary,
                status="succeeded")


async def _conversational_flow(task_id: str, request_id: str, message: str) -> None:
    """Quick chat reply for greetings/small-talk. Uses the on-device model when
    available (constrained, never fabricates), canned otherwise. Pure greetings
    get an instant canned reply. Never spawns the agent loop."""
    low = message.lower().strip()
    reply = ""
    if not _GREETING_RE.match(low) and _ollama_available():
        try:
            from app.services.providers.ollama_provider import OLLAMA_PROVIDER
            res = await asyncio.to_thread(
                OLLAMA_PROVIDER.complete,
                {"prompt": message, "system": _CHAT_SYSTEM, "tier": "T2",
                 "timeout_s": 30})
            if res.get("ok") and (res.get("text") or "").strip():
                # Local models often emit em/en dashes despite the system prompt;
                # normalize to house style (commas).
                reply = _house_style(str(res["text"]))
                await _account(task_id, request_id, tier="T2", agent="vance",
                               in_tok=0, out_tok=0, reason="local chat reply",
                               is_model_call=True)
        except Exception:  # noqa: BLE001 — fall back to a canned reply
            reply = ""
    if not reply:
        reply = _canned_chat_reply(low)
        await _account(task_id, request_id, tier="T0", agent="vance",
                       in_tok=0, out_tok=0, reason="canned chat reply",
                       is_model_call=False)
    TASK_STORE.update(task_id, status="succeeded", status_reason="chat",
                      result_summary=reply, finished_at=time.time(),
                      current_step=1, total_steps=1)
    TASK_STORE.add_log(task_id, "info", "conversational reply")
    await _emit("task_completed", request_id, task_id, summary=reply,
                status="succeeded")


async def _local_text_flow(task_id: str, request_id: str, message: str,
                           text_intent: str) -> None:
    """Run a low-risk text intent on the on-device model (free, private). Honest:
    succeeds only with real local output; any failure falls back to OpenClaw."""
    SESSION_MAPPER.session_for(task_id)
    await _emit("tool_started", request_id, task_id, tool_name="local_model",
                summary=f"{text_intent} on local model", step_index=1,
                total_steps=1, risk="safe")
    TASK_STORE.add_log(task_id, "tool", f"local_model: {text_intent} (on-device, free)")
    from app.services.local_text import run_quick_text
    res = await asyncio.to_thread(run_quick_text, text_intent, message)
    if res.get("ok") and (res.get("text") or "").strip():
        text = _house_style(res["text"])
        await _account(task_id, request_id, tier="T1", agent="atlas",
                       in_tok=0, out_tok=0, reason="local model (ollama)",
                       is_model_call=False)
        await _emit("tool_completed", request_id, task_id, tool_name="local_model",
                    summary=f"local {res.get('model')}", status="ok",
                    step_index=1, total_steps=1)
        TASK_STORE.update(task_id, status="succeeded", status_reason="completed",
                          result_summary=text, finished_at=time.time(),
                          current_step=1, total_steps=1)
        await _emit("usage", request_id, task_id, summary="local model op",
                    metadata={"provider": "ollama", "model": res.get("model"),
                              "credits_spent": 0, "estimated_cost_usd": 0.0})
        await _emit("task_completed", request_id, task_id, summary=text,
                    status="succeeded")
        return
    # Local unavailable/failed → honest OpenClaw fallback (never fabricate).
    TASK_STORE.add_log(task_id, "info",
                       f"local model unavailable ({res.get('reason')}) → OpenClaw")
    await _openclaw_general_flow(task_id, request_id, message, actionable=False)


async def _local_general_answer(task_id: str, request_id: str, message: str) -> bool:
    """Answer a non-actionable general request on the on-device model (free,
    private). Returns True only when a real local reply was produced; never
    fabricates. Honest by construction: the system prompt forbids claiming any
    external action was taken (the local model cannot browse, use apps, or send)."""
    # Identity questions get a deterministic, on-brand answer (works offline too,
    # before the model-availability gate). Never let the local model freewheel here.
    if _IDENTITY_RE.search(message or ""):
        SESSION_MAPPER.session_for(task_id)
        TASK_STORE.update(task_id, status="succeeded", status_reason="completed",
                          result_summary=_VANCE_IDENTITY, finished_at=time.time(),
                          current_step=1, total_steps=1,
                          state_json={"identity_answer": True})
        await _emit("task_completed", request_id, task_id, summary=_VANCE_IDENTITY,
                    status="succeeded")
        return True
    if not _ollama_available():
        return False
    SESSION_MAPPER.session_for(task_id)
    await _emit("tool_started", request_id, task_id, tool_name="local_model",
                summary="answer on local model", step_index=1,
                total_steps=1, risk="safe")
    TASK_STORE.add_log(task_id, "tool", "local_model: answer (on-device, free)")
    system = (
        _VANCE_PERSONA + " You are answering on a local on-device model. Answer the user's "
        "message directly and helpfully in clear prose. You are NOT browsing the web, using "
        "apps, or taking any external action right now, so never claim you did or will. If a "
        "request truly needs an action you cannot take here, say so briefly and answer what you can."
    )
    # Bounded adaptive retry (harness discipline): the local text call is
    # idempotent, so one retry after a failure is safe. Two failures end the
    # attempt honestly (returns False, caller degrades to plan_only). The
    # side-effectful OpenClaw loop is deliberately NOT auto-retried: re-running
    # an agent session could repeat real-world actions.
    res: Any = None
    for attempt in (1, 2):
        try:
            from app.services.providers.ollama_provider import OLLAMA_PROVIDER
            res = await asyncio.to_thread(
                OLLAMA_PROVIDER.complete,
                {"tier": "T1", "prompt": message, "system": system})
        except Exception as exc:  # noqa: BLE001 — never crash the flow
            res = {"ok": False, "error": type(exc).__name__}
        if isinstance(res, dict) and res.get("ok") and (res.get("text") or ""):
            break
        if attempt == 1:
            why = (res or {}).get("error") if isinstance(res, dict) else None
            TASK_STORE.add_log(task_id, "warn",
                               f"retry 1/2: local model call failed "
                               f"({why or 'empty reply'})")
            TASK_STORE.add_step(task_id, kind="retry",
                                summary="local model retry 1/2", status="warn")
    text = _house_style(res.get("text") or "") if isinstance(res, dict) else ""
    if not (isinstance(res, dict) and res.get("ok") and text):
        return False
    await _account(task_id, request_id, tier="T1", agent="atlas",
                   in_tok=0, out_tok=0, reason="local model (ollama) answer",
                   is_model_call=False)
    await _emit("tool_completed", request_id, task_id, tool_name="local_model",
                summary=f"local {res.get('model')}", status="ok",
                step_index=1, total_steps=1)
    TASK_STORE.update(task_id, status="succeeded", status_reason="completed",
                      result_summary=text, finished_at=time.time(),
                      current_step=1, total_steps=1,
                      state_json={"native_local_answer": True})
    await _emit("usage", request_id, task_id, summary="local model answer",
                metadata={"provider": "ollama", "model": res.get("model"),
                          "credits_spent": 0, "estimated_cost_usd": 0.0})
    await _emit("task_completed", request_id, task_id, summary=text,
                status="succeeded")
    return True


def spawn_task(task_id: str, request_id: str, message: str, user_id: str,
               project_id: str = "personal",
               autonomy_mode: str = "ASK_ALWAYS") -> asyncio.Task:
    """Fire-and-forget the engine on the running loop."""
    return asyncio.create_task(
        run_task(task_id, request_id, message, user_id, project_id, autonomy_mode)
    )
