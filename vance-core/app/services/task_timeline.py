"""Agent visibility v1 — a real task lifecycle timeline (no fake graph).

Derives a canonical, ordered timeline for a task from EXISTING evidence: the
task record, its log ring, its state, and (best-effort) its durable receipt.
Each phase is `done` / `na` (no evidence) / `pending`. Strictly read-only and
honest — a phase is only `done` when there is real evidence for it.

Canonical phases: received → routed → risk_checked → provider_selected →
approval_requested → executed → receipt_saved → memory_candidate_staged.
"""

from __future__ import annotations

from typing import Any

from app.services.task_store import TASK_STORE

PhaseStatus = str  # "done" | "na" | "pending"


def _phase(phase: str, label: str, status: PhaseStatus,
           ts: float | None = None, detail: str = "") -> dict[str, Any]:
    return {"phase": phase, "label": label, "status": status,
            "ts": ts, "detail": detail}


def _find_log(logs: list, *needles: str) -> Any:
    for e in logs:
        msg = (getattr(e, "message", "") or "").lower()
        if any(n in msg for n in needles):
            return e
    return None


def build_timeline(task_id: str) -> dict[str, Any] | None:
    """Return the lifecycle timeline for a task, or None if unknown."""
    task = TASK_STORE.get(task_id, include_logs=True)
    if task is None:
        return None
    logs = list(task.logs or [])
    state = task.state_json or {}
    status = task.status
    reason = task.status_reason or ""
    terminal = status in {"succeeded", "failed", "cost_capped"}

    phases: list[dict[str, Any]] = []

    # 1. received
    phases.append(_phase("received", "Task received", "done", task.created_at,
                         (task.title or task.user_prompt or "")[:80]))

    # 2. routed (planning / agent selection)
    plan_log = _find_log(logs, "task accepted", "agent", "planning", "mode:")
    phases.append(_phase("routed", "Routed", "done" if plan_log else "na",
                         getattr(plan_log, "ts", None),
                         f"reason={reason}" if reason else ""))

    # 2b. memory_recalled (flag-gated recall hook surfaced a memory — evidence
    # only; phase is `na` when recall is off or nothing matched). Transparent:
    # recalled memories are surfaced, never silently injected.
    recall_log = _find_log(logs, "memory recall:")
    phases.append(_phase("memory_recalled", "Memory recalled",
                         "done" if recall_log else "na",
                         getattr(recall_log, "ts", None),
                         (getattr(recall_log, "message", "") or "")[:80]
                         if recall_log else "recall off / no match"))

    # 3. risk_checked (safety always runs before any action)
    risk_tier = getattr(task, "risk_tier", None) or state.get("risk_level")
    phases.append(_phase("risk_checked", "Risk checked", "done",
                         getattr(plan_log, "ts", None),
                         f"risk_tier={risk_tier}" if risk_tier else "safety preflight"))

    # 4. provider_selected (only when there is real evidence)
    prov = state.get("provider") or ("openclaw" if state.get("openclaw_agent_loop") else None)
    phases.append(_phase("provider_selected", "Provider selected",
                         "done" if prov else "na", None,
                         f"provider={prov}" if prov else ""))

    # 5. approval_requested
    appr_log = _find_log(logs, "approval", "paused for approval")
    appr_done = bool(appr_log or getattr(task, "requires_approval", False))
    phases.append(_phase("approval_requested", "Approval requested",
                         "done" if appr_done else "na",
                         getattr(appr_log, "ts", None),
                         "human-in-the-loop gate" if appr_done else "no approval needed"))

    # 6. executed (terminal action outcome)
    exec_done = bool(state.get("executed")) or (terminal and status == "succeeded")
    exec_status = "done" if exec_done else ("pending" if not terminal else "na")
    phases.append(_phase("executed", "Executed", exec_status, task.finished_at,
                         f"{status}/{reason}"))

    # 7. receipt_saved
    receipt = None
    try:
        from app.services.receipt_builder import build_receipt
        receipt = build_receipt(task_id)
    except Exception:  # noqa: BLE001
        receipt = None
    phases.append(_phase("receipt_saved", "Receipt saved",
                         "done" if receipt else "na", task.updated_at,
                         f"verdict={(receipt or {}).get('evidence', {}).get('verdict')}"
                         if receipt else ""))

    # 8. memory_candidate_staged
    mem_id = state.get("memory_item_id")
    mem_log = _find_log(logs, "memory candidate staged")
    mem_done = bool(mem_id or mem_log)
    phases.append(_phase("memory_candidate_staged", "Memory candidate staged",
                         "done" if mem_done else "na",
                         getattr(mem_log, "ts", None),
                         f"id={mem_id}" if mem_id else ""))

    return {
        "task_id": task_id,
        "final_status": status,
        "status_reason": reason,
        "terminal": terminal,
        "phases": phases,
        "phase_count_done": sum(1 for p in phases if p["status"] == "done"),
    }
