"""Gated browser task endpoint — POST /api/v3/browser/run.

Auth-required. Runs the active BrowserProvider's safety preflight and (when
wired + confirmed) execution. Every call creates a BackendTask + logs the
action/refusal so it appears in the timeline and a durable receipt. NEVER
returns fake success: a refused/needs-approval/execution-not-wired outcome is
reported honestly. No UI.
"""

from __future__ import annotations

import time

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.schemas.tasks import BackendTask
from app.services.browser_use_provider import (BrowserUseMCPProvider,
                                               select_browser_provider_from_config)
from app.services.task_store import TASK_STORE

router = APIRouter(prefix="/api/v3/browser")


def _persist_receipt(task_id: str) -> None:
    try:
        from app.services.receipt_builder import build_receipt
        from app.services.receipt_store import RECEIPT_STORE
        rec = build_receipt(task_id)
        if rec is not None:
            RECEIPT_STORE.save(rec)
    except Exception:  # noqa: BLE001
        pass


@router.get("/status")
async def browser_status(_p: Principal = Depends(require_principal)) -> dict:
    select_browser_provider_from_config()
    from app.services.browser_provider import BROWSER_PROVIDERS
    return BROWSER_PROVIDERS.status()


@router.post("/run")
async def browser_run(body: dict = Body(...),
                      principal: Principal = Depends(require_principal)) -> dict:
    goal = str((body or {}).get("goal", "")).strip()
    url = str((body or {}).get("url") or (body or {}).get("domain") or "").strip()
    autonomy_mode = str((body or {}).get("autonomy_mode", "ASK_ALWAYS"))
    action = str((body or {}).get("action", "navigate")).strip().lower() or "navigate"
    action_args = (body or {}).get("action_args") or {}

    select_browser_provider_from_config()
    from app.services.browser_provider import BROWSER_PROVIDERS
    provider = BROWSER_PROVIDERS.active()

    # Create a task so the browser action is recorded in the timeline + a
    # durable receipt is produced (derived from these logs).
    task = BackendTask(title=(goal or url)[:80], user_prompt=f"[browser] {goal} @ {url}",
                       risk_tier="medium",
                       metadata_json={"kind": "browser_task", "user_id": principal.user_id,
                                      "url": url, "autonomy_mode": autonomy_mode})
    TASK_STORE.create(task)
    TASK_STORE.add_log(task.id, "info", f"browser_task goal={goal[:120]} url={url[:120]}")

    if not isinstance(provider, BrowserUseMCPProvider):
        result = {"status": "refused", "reason": "browser_provider_disabled",
                  "detail": f"active provider '{provider.name()}' cannot run tasks",
                  "executed": False, "provider": provider.name()}
    else:
        # run_task may spawn the MCP child + block for up to the session
        # timeout — keep it off the event loop. Register a cancel token so
        # POST /api/v3/tasks/{id}/cancel can stop the in-flight run.
        import asyncio
        from app.services.browser_cancel import BROWSER_CANCEL
        token = BROWSER_CANCEL.register(task.id)
        try:
            result = await asyncio.to_thread(
                provider.run_task, goal=goal, url=url,
                autonomy_mode=autonomy_mode, action=action,
                action_args=action_args, cancel_token=token)
        finally:
            BROWSER_CANCEL.release(task.id)

    # Log each action (no secrets — these are provider action records).
    for a in result.get("actions", []):
        TASK_STORE.add_log(task.id, "tool", f"browser action: {a}")
    reason = result.get("status", "unknown")

    # A cancelled run is terminal + honest — never success, receipt preserved.
    if reason == "cancelled":
        TASK_STORE.update(task.id, status="cancelled", status_reason="user_cancelled",
                          finished_at=time.time(),
                          state_json={"browser_task": True, "executed": False,
                                      "browser_status": "cancelled",
                                      "child_killed": bool(result.get("child_killed"))})
        TASK_STORE.add_log(task.id, "warn", "browser task cancelled by user")
        try:
            from app.services.receipt_builder import build_receipt
            from app.services.receipt_store import RECEIPT_STORE
            rec = build_receipt(task.id)
            if rec is not None:
                RECEIPT_STORE.save(rec)
        except Exception:  # noqa: BLE001
            pass
        return {"task_id": task.id, "result": result}

    if reason == "needs_approval":
        # P2: hand the gated action off to the approval_engine instead of
        # dead-ending it. This produces a real, resolvable pending Approval
        # (surfaced at /api/v3/approvals/pending) and pauses the task —
        # nothing is auto-approved and nothing executes without a human.
        from app.services import approval_engine
        action_class = result.get("action_class") or "browser_action"
        domain = result.get("domain") or url
        risk_reason = result.get("detail") or "action requires approval"
        proposed_action = result.get("proposed_action") or f"{action_class} at {domain}"
        appr = approval_engine.request_approval(
            task_id=task.id,
            action_type=f"browser_{action_class}",
            title=f"Approve browser action: {action_class.replace('_', ' ')}",
            summary=(f"Vance wants to perform a gated browser action "
                     f"('{action_class}') at {url}. It will NOT proceed "
                     f"without your approval."),
            reason=risk_reason,
            risk_level="high",
            destination=url,
            data_involved=f"action={action_class}; goal={goal[:160]}",
            # Full handoff context: goal, url/domain, action type, risk reason,
            # and the proposed browser action.
            proposed_payload={"goal": goal, "url": url, "domain": domain,
                              "action_type": action_class, "action": action,
                              "action_args": action_args,
                              "proposed_action": proposed_action,
                              "risk_reason": risk_reason},
        )
        result["approval_id"] = appr.id
        TASK_STORE.update(task.id, status="waiting_approval", requires_approval=True,
                          risk_tier="high", status_reason="browser_needs_approval",
                          state_json={"browser_task": True, "executed": False,
                                      "browser_status": reason, "approval_id": appr.id})
        TASK_STORE.add_log(task.id, "warn",
                           f"browser action '{action_class}' paused for approval",
                           {"approval_id": appr.id})
    else:
        final_status = "succeeded" if result.get("executed") else "failed"
        TASK_STORE.update(task.id, status=final_status, status_reason=f"browser_{reason}",
                          finished_at=time.time(),
                          state_json={"browser_task": True, "executed": bool(result.get("executed")),
                                      "browser_status": reason})
        TASK_STORE.add_log(task.id, "info", f"browser_task final={reason}")

    # Persist a durable receipt for the browser task (best-effort).
    _persist_receipt(task.id)

    return {"task_id": task.id, "result": result}


@router.post("/proceed/{approval_id}")
async def browser_proceed(approval_id: str,
                          principal: Principal = Depends(require_principal)) -> dict:
    """Execute a gated browser action AFTER its approval has been granted.

    The action runs with approved=True, which clears ONLY the action-approval
    gate — the payment hard-block and the domain allow-list are re-checked in
    run_task and can never be bypassed. The result is receipted; a refusal
    (e.g. a payment target) is reported honestly and never executes."""
    from app.services import approval_engine

    appr = approval_engine.get(approval_id)
    if appr is None:
        return JSONResponse({"detail": "approval_not_found"}, status_code=404)
    if appr.status != "approved":
        return JSONResponse(
            {"detail": f"approval not granted (status={appr.status})"},
            status_code=409)

    pp = appr.proposed_payload or {}
    goal = str(pp.get("goal", ""))
    url = str(pp.get("url", ""))
    action = str(pp.get("action", "navigate"))
    action_args = pp.get("action_args") or {}
    task_id = appr.task_id

    select_browser_provider_from_config()
    from app.services.browser_provider import BROWSER_PROVIDERS
    provider = BROWSER_PROVIDERS.active()
    if not isinstance(provider, BrowserUseMCPProvider):
        return JSONResponse({"detail": "browser_provider_disabled"}, status_code=409)

    TASK_STORE.add_log(task_id, "info",
                       f"proceeding with approved browser action '{action}'")
    import asyncio
    from app.services.browser_cancel import BROWSER_CANCEL
    token = BROWSER_CANCEL.register(task_id)
    try:
        result = await asyncio.to_thread(
            provider.run_task, goal=goal, url=url, action=action,
            action_args=action_args, approved=True, cancel_token=token)
    finally:
        BROWSER_CANCEL.release(task_id)

    for a in result.get("actions", []):
        TASK_STORE.add_log(task_id, "tool", f"browser action: {a}")
    executed = bool(result.get("executed"))
    final = "succeeded" if executed else (
        "cancelled" if result.get("status") == "cancelled" else "failed")
    TASK_STORE.update(task_id, status=final,
                      status_reason=f"browser_proceed_{result.get('status')}",
                      finished_at=time.time(),
                      state_json={"browser_task": True, "executed": executed,
                                  "browser_status": result.get("status"),
                                  "approval_id": approval_id})
    _persist_receipt(task_id)
    return {"task_id": task_id, "approval_id": approval_id, "result": result}
