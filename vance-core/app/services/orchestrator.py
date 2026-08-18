"""Vance-native serial orchestrator — v1 (Slice B, flag-gated, OFF by default).

Shape (serial, no parallel agents): decompose → assign → execute serially →
merge → merged receipt tree. Safety-first:
  * OFF unless `VANCE_ORCHESTRATOR_ENABLED` is set — executes NOTHING otherwise.
  * v1 only handles HARMLESS text/research/planning subtasks (summarize /
    plan_text / extract). It NEVER sends email, makes payments, runs browser/
    tool actions, or does anything destructive.
  * Approvals preserved: if a subtask classifies as high-risk/blocked, the run
    STOPS at that subtask (status `awaiting_approval`/`blocked`) and does NOT
    execute the rest — the human-in-the-loop interrupt point (LangGraph-style).
  * Each subtask records its `provider_resolution`; eligible text subtasks route
    through the local/eco path (Ollama when available, else honest OpenClaw
    fallback). No fabricated output.

This is a rule-based planner v1 (no LLM decomposition yet) — honest and
deterministic, so it is fully testable offline.
"""

from __future__ import annotations

import re
import threading
import uuid
from dataclasses import dataclass, field
from typing import Any

from app.services import local_text, model_router
from app.services.model_provider import route_to_provider
from app.services.risk_engine import classify as classify_risk

_STEP_RE = re.compile(r"^\s*(?:\d+[.)]|[-*])\s+(.+)$", re.M)
_RESEARCH_RE = re.compile(
    r"\b(research|find out|look up|search for|latest|current|news about|what is|who is)\b", re.I)
_MAX_SUBTASKS = 6


@dataclass
class SubTask:
    id: str
    title: str
    intent: str          # one of local_text.ELIGIBLE_INTENTS
    prompt: str

    def public(self) -> dict[str, Any]:
        # NOTE: prompt is intentionally omitted from public/diagnostics views.
        return {"id": self.id, "title": self.title, "intent": self.intent}


@dataclass
class Plan:
    id: str
    request_chars: int
    subtasks: list[SubTask] = field(default_factory=list)

    def public(self) -> dict[str, Any]:
        return {"plan_id": self.id, "request_chars": self.request_chars,
                "subtask_count": len(self.subtasks),
                "subtasks": [s.public() for s in self.subtasks]}


_LAST: dict[str, Any] = {"plan_titles": [], "status": None}
_LOCK = threading.RLock()


def enabled() -> bool:
    from app.config import orchestrator_enabled
    return orchestrator_enabled()


def decompose(request: str) -> Plan:
    """Rule-based v1 decomposition into harmless text subtasks. Explicit
    numbered/bulleted steps become one subtask each; otherwise a default
    understand → outline → synthesize text pipeline over the request."""
    request = (request or "").strip()
    pid = f"orc_{uuid.uuid4().hex[:12]}"
    steps = [m.strip() for m in _STEP_RE.findall(request)][:_MAX_SUBTASKS]
    subtasks: list[SubTask] = []
    # Research-shaped request → a real web_search subtask first, then synthesis.
    if not steps and _RESEARCH_RE.search(request):
        subtasks = [
            SubTask(f"{pid}-s0", "Research the web", "research", request),
            SubTask(f"{pid}-s1", "Synthesize findings", "plan_text",
                    f"Synthesize a concise answer from the research (text only):\n{request}"),
        ]
        return Plan(id=pid, request_chars=len(request), subtasks=subtasks)
    if len(steps) >= 2:
        for i, step in enumerate(steps):
            subtasks.append(SubTask(
                id=f"{pid}-s{i}", title=step[:80], intent="plan_text",
                prompt=f"Plan/outline this step (text only, no actions): {step}"))
    else:
        subtasks = [
            SubTask(f"{pid}-s0", "Understand the request", "summarize",
                    f"Summarize what is being asked, in 3 bullets:\n{request}"),
            SubTask(f"{pid}-s1", "Outline an approach", "plan_text",
                    f"Outline a step-by-step approach (text only, no actions):\n{request}"),
            SubTask(f"{pid}-s2", "Synthesize a plan", "plan_text",
                    f"Synthesize the above into a concise plan:\n{request}"),
        ]
    return Plan(id=pid, request_chars=len(request), subtasks=subtasks)


def preview(request: str, *, mode: str | None = None) -> dict[str, Any]:
    """Plan-only PREVIEW (Simple Mode 'Plan a multi-step task' card). Decomposes
    the request and annotates each subtask with its risk + whether it WOULD pause
    for approval — executing NOTHING. Harmless planning, so it works regardless
    of the execution flag (which only gates real execution)."""
    request = (request or "").strip()
    if not request:
        return {"ok": False, "reason": "request_required"}
    plan = decompose(request)
    with _LOCK:
        _LAST["plan_titles"] = [s.title for s in plan.subtasks]
    annotated: list[dict[str, Any]] = []
    approval_stops: list[str] = []
    for st in plan.subtasks:
        # Classify the user's ORIGINAL step (title) so the preview honestly tells
        # them which steps describe a real-world action. v1 only ever PLANS such
        # a step as text; actually doing it becomes a separate approval-gated
        # task — so we surface it as an approval stop rather than hide it.
        risk = classify_risk(st.title)
        would_pause = risk.is_blocked or risk.level in ("high", "medium")
        row = {**st.public(), "risk_level": risk.level,
               "would_pause": would_pause,
               "kind": ("research" if st.intent == "research" else "text")}
        if would_pause:
            row["pause_reason"] = (
                "payment/blocked — Vance won't do this; it can only plan it as text"
                if risk.is_blocked else
                "real-world action — Vance plans it as text; doing it for real "
                "needs a separate approval")
            approval_stops.append(st.id)
        annotated.append(row)
    return {
        "ok": True, "preview": True, "executed": False,
        "execution_enabled": enabled(),
        "plan_id": plan.id,
        "subtask_count": len(annotated),
        "subtasks": annotated,
        "approval_stops": approval_stops,
        "note": ("preview only — nothing executed. Run executes serially and "
                 "stops at the first subtask that needs your approval."
                 + ("" if enabled() else
                    " Execution is OFF (set VANCE_ORCHESTRATOR_ENABLED=1).")),
    }


async def run(request: str, *, mode: str | None = None, dry_run: bool = False) -> dict[str, Any]:
    """Decompose + (optionally) execute serially. Returns a merged receipt tree.
    Disabled → honest refusal (executes nothing). dry_run → plan only. Research
    subtasks call real web_search when the gateway is up (honest fallback when
    not). Async because web_search is async."""
    if not enabled():
        return {"ok": False, "reason": "orchestrator_disabled",
                "detail": "set VANCE_ORCHESTRATOR_ENABLED=1 to run"}
    plan = decompose(request)
    with _LOCK:
        _LAST["plan_titles"] = [s.title for s in plan.subtasks]
    if dry_run:
        with _LOCK:
            _LAST["status"] = "planned"
        return {"ok": True, "dry_run": True, "executed": False,
                "plan": plan.public()}

    results: list[dict[str, Any]] = []
    status = "succeeded"
    for st in plan.subtasks:
        risk = classify_risk(st.prompt)
        # Human-in-the-loop interrupt: stop at the first risky/blocked subtask.
        if risk.is_blocked:
            results.append({**st.public(), "status": "blocked",
                            "reason": "payment/blocked content — not executed"})
            status = "blocked"
            break
        if risk.level == "high":
            results.append({**st.public(), "status": "needs_approval",
                            "action_type": risk.action_type,
                            "reason": "high-risk subtask — paused for approval"})
            status = "awaiting_approval"
            break
        if st.intent == "research":
            # Real web_search via OpenClaw (read-only). Honest fallback if the
            # gateway is unavailable — never fabricates results.
            results.append(await _run_research(st))
            continue
        # Harmless text subtask → local/eco route (honest OpenClaw fallback).
        decision = model_router.route(intent=st.intent, risk_level="safe",
                                      message=st.prompt)
        resolution = route_to_provider(decision, mode=mode, local_eligible=True)
        out = local_text.run_quick_text(st.intent, st.prompt, mode=mode)
        results.append({
            **st.public(),
            "status": "executed" if out.get("ok") else "fell_back",
            "provider": out.get("provider") or resolution.provider.value,
            "model": out.get("model") or resolution.model,
            "routed_local": bool(out.get("routed_local")),
            "ok": bool(out.get("ok")),
            "summary": (out.get("text", "")[:160] if out.get("ok")
                        else f"fallback → {out.get('provider', 'openclaw')} ({out.get('reason')})"),
            "est_cost_usd": out.get("est_cost_usd", out.get("openclaw_est_cost_usd")),
        })
    with _LOCK:
        _LAST["status"] = status
    return {
        "ok": status == "succeeded",
        "executed": True,
        "orchestration_id": plan.id,
        "mode": mode or "default",
        "status": status,
        "request_chars": plan.request_chars,
        "subtasks": results,
        "provider_summary": _provider_summary(results),
        "note": ("serial orchestrator v1 — harmless text/planning only; stops at "
                 "the first high-risk subtask (approval interrupt)"),
    }


async def _run_research(st: SubTask) -> dict[str, Any]:
    """Execute a research subtask via real web_search (read-only). Honest result
    + per-subtask receipt fields; never fabricates results."""
    try:
        from app.services.web_search import WEB_SEARCH
        sr = await WEB_SEARCH.search(st.prompt, limit=3)
    except Exception as exc:  # noqa: BLE001
        sr = {"ok": False, "status": f"error:{type(exc).__name__}", "count": 0,
              "results": []}
    ok = bool(sr.get("ok"))
    titles = [str(r.get("title", ""))[:60] for r in (sr.get("results") or [])][:3]
    return {
        **st.public(),
        "status": "executed" if ok else "fell_back",
        "provider": "openclaw:web_search",
        "ok": ok,
        "results_count": sr.get("count", 0),
        "untrusted_content": True,
        "summary": (" · ".join(titles) if ok and titles
                    else f"web_search {sr.get('status')} (gateway needed)"),
        "est_cost_usd": 0.0,
    }


def _provider_summary(results: list[dict[str, Any]]) -> dict[str, int]:
    summary: dict[str, int] = {}
    for r in results:
        p = r.get("provider")
        if p:
            summary[p] = summary.get(p, 0) + 1
    return summary


def status() -> dict[str, Any]:
    """Diagnostics — enabled flag + last plan shape (TITLES ONLY, no prompts)."""
    from app.config import vance_mode
    with _LOCK:
        return {
            "enabled": enabled(),
            "mode": vance_mode(),
            "version": "v1-serial",
            "parallel": False,
            "eligible_intents": list(local_text.ELIGIBLE_INTENTS),
            "research_subtasks": "web_search (real when gateway up, honest fallback otherwise)",
            "last_plan_titles": list(_LAST["plan_titles"]),
            "last_run_status": _LAST["status"],
            "note": "OFF by default; harmless text/planning only; approval-preserving",
        }
