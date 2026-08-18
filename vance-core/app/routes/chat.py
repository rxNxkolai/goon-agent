"""Core chat / agent-loop routes — VANCE_CORE_API_CONTRACT §3 (JWT).

`POST /chat` creates a Vance task, registers the SSE owner for the
client's `request_id`, kicks the task engine in the background, and
returns a `ChatResponse` immediately — the frontend then opens
`GET /stream/{request_id}` (contract §4A) for live events.

`/tools/execute` and `/plan/execute` are contract-valid scaffolds this
sprint (honest `implemented:false` payload) — they do NOT fake tool
execution. `/chat` is functional enough to create + stream a real task.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Body, Depends

from app.auth import Principal, require_principal
from app.schemas.approvals import ResumeApprovalRequest
from app.schemas.chat import ChatRequest, ChatResponse
from app.schemas.tasks import BackendTask
from app.services import approval_engine
from app.services.task_engine import spawn_task
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

router = APIRouter()


@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, principal: Principal = Depends(require_principal)) -> ChatResponse:
    project_id = "personal"
    if req.project_context and req.project_context.project_id:
        project_id = req.project_context.project_id
    elif req.project_id:
        project_id = req.project_id

    metadata = {"request_id": req.request_id, "project_id": project_id,
                "autonomy_mode": req.autonomy_mode,
                "budget": req.budget}
    if req.autonomy_scope:
        # Governor grant rides task metadata (JSON-safe dict; the engine
        # consults it only when the scopes flag is on).
        metadata["autonomy_scope"] = req.autonomy_scope
    task = BackendTask(
        title=req.message[:80],
        user_prompt=req.message,
        metadata_json=metadata,
        state_json={"request_id": req.request_id},
    )
    TASK_STORE.create(task)
    HUB.register_owner(req.request_id, principal.user_id, task_id=task.id)
    spawn_task(task.id, req.request_id, req.message, principal.user_id, project_id,
               req.autonomy_mode)

    return ChatResponse(
        reply=("Working on it — streaming live progress. "
               "Open the activity stream to follow along."),
        request_id=req.request_id,
        kind="normal",
        activity=[{"type": "task_created",
                   "message": f"Started: {task.title}" if task.title
                   else "Task started"}],
        handled_by="vance-core",
    )


@router.post("/tools/execute")
async def tools_execute(body: dict = Body(...),
                        _p: Principal = Depends(require_principal)) -> dict:
    name = body.get("name") or body.get("tool_name") or ""
    # Honest scaffold: direct tool execution routes through the Phase 6
    # risk/approval engine + tool registry, not yet wired this sprint.
    return {
        "ok": False,
        "result": {
            "implemented": False,
            "reason": "direct /tools/execute routes via Phase 6 risk+tool registry",
            "next_step": "Phase 6: risk_engine + tools/registry -> OpenClaw tools.invoke",
            "requested_tool": name,
        },
    }


@router.post("/plan/execute")
async def plan_execute(body: dict = Body(...),
                       _p: Principal = Depends(require_principal)) -> dict:
    steps = body.get("plan", []) or []
    return {
        "steps": [
            {"id": s.get("id", str(i)), "tool_name": s.get("tool_name", ""),
             "status": "skipped",
             "error": "plan executor lands Phase 6 (no fake execution)"}
            for i, s in enumerate(steps)
        ]
    }


@router.post("/autonomy/resume")
async def autonomy_resume(req: ResumeApprovalRequest,
                          _p: Principal = Depends(require_principal)) -> ChatResponse:
    """Resolve a pending approval by token (== approval id). Real resume:
    the paused task coroutine wakes from `wait_for_decision` and either
    proceeds (approved) or refuses the action (denied)."""
    approve = req.approved if req.approved is not None else (req.decision == "approve")
    decision = "approve" if approve else "deny"
    appr = approval_engine.resolve(req.approval_token, decision, note="via /autonomy/resume")
    if appr is None:
        return ChatResponse(
            reply="Approval not found or already resolved.",
            kind="normal", handled_by="vance-core",
            activity=[{"type": "approval", "message": "no-op (not pending)"}],
        )
    return ChatResponse(
        reply=(f"Approval {appr.status}. "
               + ("Resuming task." if approve else "Action will NOT be performed.")),
        kind="normal", handled_by="vance-core",
        activity=[{"type": "approval",
                   "message": f"{appr.action_type} → {appr.status}"}],
    )


@router.post("/clarify/respond")
async def clarify_respond(body: dict = Body(...),
                          _p: Principal = Depends(require_principal)) -> ChatResponse:
    return ChatResponse(
        reply="Clarification handling lands in Phase 6.",
        kind="normal",
        handled_by="vance-core",
    )
