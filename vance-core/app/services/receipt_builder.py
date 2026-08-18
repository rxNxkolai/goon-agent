"""Work receipt builder.

Synthesizes a receipt from REAL task/log/cost/approval state — no fakes.
The receipt shape collects everything Vance can prove about a task: the
user's request, the chosen model/tier, estimated token/cost, the actions
attempted and completed (via logs), approvals requested/granted/denied,
blocked actions (payment hard-block, risk gates), memory writes (when the
inbox lands), and the final status. Numeric estimates are always flagged
`estimated=True` so callers never mistake them for real provider billing.

This module is a derivation layer over existing in-memory stores
(TASK_STORE + COST_TRACKER + APPROVAL_STORE). Durable receipt persistence
(SQLite) is the next layer; today the receipt is reconstructable on demand
from the live state.
"""

from __future__ import annotations

import re
import time
from typing import Any

from app.services.approval_store import APPROVAL_STORE
from app.services.cost_tracker import COST_TRACKER
from app.services.task_store import TASK_STORE

# Heuristics for log mining. Receipts derive from REAL logs/events — these
# patterns only classify, they never invent data.
_TOOL_LOG_PATTERN = re.compile(r"tool[_:\s]+([A-Za-z][\w\-\.]+)", re.I)
_BLOCKED_PATTERN = re.compile(r"\b(blocked|refused|denied|hard[-_]?block)\b", re.I)
_MEMORY_PATTERN = re.compile(r"\b(memory[_\s]+write|remember(ed)?)\b", re.I)


_SUCCESS_STATES = {"succeeded", "completed", "done"}
_TERMINAL_FAILURE = {"failed", "error", "cancelled", "denied", "refused"}


def _build_evidence(task: Any, state: dict, actions_completed: list[dict],
                    blocked: list[dict]) -> dict[str, Any]:
    """Derive proof-of-completion signals from REAL task state only.

    `supports_success_claim` is True ONLY when there is concrete evidence the
    task actually accomplished something — a terminal success status plus at
    least one real completion signal (a completed action, an observed provider
    reply, or a recorded final URL/result). Honest refusals and incomplete runs
    return False so a reply can never narrate a success it cannot prove.
    """
    status = (task.status or "").lower()
    status_reason = (getattr(task, "status_reason", "") or "").lower()
    executed = bool(state.get("executed"))
    provider_replied = bool(state.get("provider_reply_observed"))
    final_url = state.get("browser_url") or state.get("final_url")
    result_summary = getattr(task, "result_summary", None)

    # A task can finish with status=succeeded yet not actually have DONE the work
    # — e.g. an OpenClaw "plan_only" fallback when the gateway WS isn't connected,
    # or any recorded blocker. Such a run must NEVER support a success claim, even
    # though it has a (placeholder) result_summary. This is the exact hallucinated-
    # success case the evidence field exists to catch.
    did_not_execute = bool(
        state.get("openclaw_blocker")
        or status_reason == "plan_only"
        or status_reason.endswith("_blocked")
        or status_reason == "browser_provider_disabled"
    )

    signals: list[str] = []
    if status:
        signals.append(f"final_status={status}")
    if status_reason:
        signals.append(f"status_reason={status_reason}")
    if did_not_execute:
        signals.append("did_not_execute=true")
    if actions_completed:
        signals.append(f"actions_completed={len(actions_completed)}")
    if provider_replied:
        signals.append("provider_reply_observed=true")
    if final_url:
        signals.append(f"final_url={str(final_url)[:200]}")
    if result_summary:
        signals.append("result_summary_present=true")
    if blocked:
        signals.append(f"blocked_actions={len(blocked)}")
    if "executed" in state:
        signals.append(f"executed={executed}")

    # "Strong" signal = the work demonstrably happened. A bare result_summary is
    # NOT strong on its own (it may be a fallback/placeholder message). A browser
    # action that actually executed (state.executed True, not a blocked/plan-only
    # run) IS strong evidence the work was done.
    strong_signal = bool(actions_completed or provider_replied or final_url
                         or (executed and not did_not_execute))
    is_success_state = status in _SUCCESS_STATES
    supports_success = (
        is_success_state
        and strong_signal
        and not did_not_execute
        and status not in _TERMINAL_FAILURE
    )

    if supports_success:
        verdict = "verified_success"
    elif did_not_execute or status in _TERMINAL_FAILURE or blocked:
        verdict = "verified_no_success"  # honest: it did not actually do the work
    else:
        verdict = "insufficient_evidence"

    return {
        "supports_success_claim": supports_success,
        "verdict": verdict,
        "signals": signals,
        "executed": executed,
        "note": ("verify-before-narrate: assert success only when "
                 "supports_success_claim is true"),
    }


def build_receipt(task_id: str) -> dict[str, Any] | None:
    """Return the receipt dict for `task_id` or None if the task is unknown."""
    task = TASK_STORE.get(task_id, include_logs=True)
    if task is None:
        return None

    logs = list(task.logs or [])
    usage = COST_TRACKER.for_task(task_id)
    approvals = APPROVAL_STORE.for_task(task_id) if hasattr(APPROVAL_STORE, "for_task") else []

    # Mine the log ring for actions, tools, blocked items, memory writes —
    # honest classification, no fabrication.
    actions_attempted: list[dict] = []
    actions_completed: list[dict] = []
    tools_used: list[str] = []
    blocked: list[dict] = []
    memory_writes: list[dict] = []
    errors: list[dict] = []

    for entry in logs:
        msg = entry.message or ""
        m = _TOOL_LOG_PATTERN.search(msg)
        if m and m.group(1).lower() not in {"started", "completed"}:
            tools_used.append(m.group(1))
        if "tool_started" in msg or "tool started" in msg:
            actions_attempted.append({"ts": entry.ts, "message": msg[:200]})
        if "tool_completed" in msg or "tool completed" in msg:
            actions_completed.append({"ts": entry.ts, "message": msg[:200]})
        if _BLOCKED_PATTERN.search(msg):
            blocked.append({"ts": entry.ts, "message": msg[:200]})
        if _MEMORY_PATTERN.search(msg):
            memory_writes.append({"ts": entry.ts, "message": msg[:200]})
        if (entry.level or "").lower() in {"error", "warn"} and entry.level == "error":
            errors.append({"ts": entry.ts, "message": msg[:200]})

    # Approvals normalization — derive granted/denied/requested counts
    # from the approval engine's authoritative state.
    approval_summary = {
        "requested": len(approvals),
        "granted": sum(1 for a in approvals if getattr(a, "decision", "") == "approve"),
        "denied": sum(1 for a in approvals if getattr(a, "decision", "") == "deny"),
        "pending": sum(1 for a in approvals if getattr(a, "decision", "") in (None, "")),
        # User steering: notes attached to decisions (deny-with-feedback /
        # approve-with-note) so the UI and follow-up runs can see WHY a human
        # stopped or allowed an action — not just the counts.
        "feedback": [
            {"action_type": getattr(a, "action_type", None),
             "decision": getattr(a, "decision", None),
             "note": str(getattr(a, "decision_note", ""))[:280]}
            for a in approvals if getattr(a, "decision_note", None)
        ],
    }

    metadata = task.metadata_json or {}
    state = task.state_json or {}

    # Blackbox step journal + REAL usage totals (telemetry truth). Additive:
    # `tokens_and_cost` keeps its estimated numbers; `usage_real` carries
    # provider-reported figures when any arrived (usage steps), so callers
    # can always tell estimates from billing-grade numbers.
    try:
        steps = TASK_STORE.steps(task_id)
    except Exception:  # noqa: BLE001 — steps are additive, never fatal
        steps = []
    real_rows = [s for s in steps if s.get("kind") == "usage"]
    usage_real = {
        "present": bool(real_rows),
        "tokens_in": sum(int(s.get("tokens_in") or 0) for s in real_rows),
        "tokens_out": sum(int(s.get("tokens_out") or 0) for s in real_rows),
        "cost_usd": round(sum(float(s.get("cost_usd") or 0.0)
                              for s in real_rows), 6),
    }

    # Evidence of completion (RESEARCH §2): concrete, state-derived proof — never
    # the agent's self-claim. `supports_success_claim` enables "verify-before-
    # narrate": a reply may only assert success when this is True. An honest
    # refusal / incomplete run yields False, defeating hallucinated success.
    evidence = _build_evidence(task, state, actions_completed, blocked)

    receipt = {
        "task_id": task.id,
        "session_id": state.get("openclaw_session_key") or state.get("request_id"),
        "user_id": metadata.get("user_id"),
        "created_at": task.created_at,
        "updated_at": task.updated_at,
        "finished_at": task.finished_at,
        "request": {
            "goal": task.user_prompt,
            "title": task.title,
            "project_id": metadata.get("project_id"),
            "autonomy_mode": metadata.get("autonomy_mode"),
        },
        "model": {
            "tier": (usage.get("by_tier") or {}),
            "provider_reply_observed": bool(state.get("provider_reply_observed")),
            "estimated": True,
        },
        "tokens_and_cost": {
            "calls": usage.get("calls", 0),
            "total_tokens_estimated": usage.get("total_tokens_estimated", 0),
            "estimated_cost_usd": usage.get("estimated_cost_usd", 0.0),
            "estimated": True,
            "budget_remaining_usd": metadata.get("budget_remaining_usd"),
        },
        "actions": {
            "attempted": actions_attempted,
            "completed": actions_completed,
            "tools_used": sorted(set(tools_used)),
        },
        "approvals": approval_summary,
        "blocked": blocked,
        "memory_writes": memory_writes,
        # Execution + draft surfaces (curated from state — no secrets). `draft`
        # is the structured email_draft / calendar_proposal for a draft-first
        # task; `sent` is always False (real send is OAuth-gated and off).
        "execution": {
            "executed": bool(state.get("executed", False)),
            "browser_status": state.get("browser_status"),
            "sent": state.get("sent"),
            "send_blocked_reason": state.get("send_blocked_reason"),
        },
        "draft": state.get("draft"),
        "payment_policy": {
            # Payment hard-block is currently the only enforced policy; the
            # extended policy engine surfaces here when wired in.
            "execution_enabled": False,
            "applied": state.get("payment_blocked", False),
        },
        # Privacy-aware routing outcome (content-free: enums/booleans/reason-tags
        # ONLY — never the prompt text, never secret values). Present even when
        # privacy routing is off (level None) so the schema is stable.
        "privacy": {
            "privacy_level": state.get("privacy_level"),
            "classification_reason": state.get("privacy_reasons", []),
            "provider_selected": state.get("privacy_provider"),
            "local_required": bool(state.get("privacy_local_required", False)),
            "cloud_fallback_approved": bool(
                state.get("privacy_cloud_fallback_approved", False)),
            "blocked": bool(state.get("privacy_blocked", False)),
            "secrets_detected": bool(state.get("privacy_secrets_detected", False)),
        },
        "errors": errors,
        "evidence": evidence,
        "steps": steps,
        "usage_real": usage_real,
        "final_status": task.status,
        "status_reason": task.status_reason,
        "result_summary": task.result_summary,
        "error_message": task.error_message,
        "schema_version": 1,
        "generated_at": time.time(),
        "durable": False,  # receipts are derived from in-memory TaskStore today
    }
    return receipt


def status() -> dict[str, Any]:
    return {"ok": True, "schema_version": 1, "durable": False,
            "derived_from": ["TASK_STORE", "COST_TRACKER", "APPROVAL_STORE"]}
