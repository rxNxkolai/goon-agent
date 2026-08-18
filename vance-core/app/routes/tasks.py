"""Durable tasks v3 — VANCE_CORE_API_CONTRACT §5 (ALL PUBLIC).

All `/api/v3/tasks*` routes are PUBLIC by contract (some frontend pollers
send no auth at all). Shapes/statuses mirror ghost-core verbatim so
`useBackendTasks`/`useTasksV2`/`useActiveTasks` work unchanged. Task
stream is contract §4B (`task`/`log`/`complete`/`error`).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse, StreamingResponse

from app.schemas.tasks import BackendTask, CreateTaskRequest
from app.services import approval_engine
from app.services.receipt_builder import build_receipt
from app.services.task_engine import spawn_task
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB
from app.streaming.sse import task_stream

router = APIRouter(prefix="/api/v3/tasks")

_SSE_HEADERS = {"Cache-Control": "no-cache", "Connection": "keep-alive",
                "X-Accel-Buffering": "no"}


@router.post("")
async def create_task(req: CreateTaskRequest) -> dict:
    task = BackendTask(
        title=req.title or req.prompt[:80],
        description=req.description or "",
        user_prompt=req.prompt,
        risk_tier=req.risk_tier or "low",
        requires_approval=bool(req.requires_approval),
        metadata_json=req.metadata or {},
    )
    TASK_STORE.create(task)
    request_id = f"req_{uuid.uuid4().hex}"
    HUB.register_owner(request_id, "dev-user-id", task_id=task.id)
    task.state_json["request_id"] = request_id
    spawn_task(task.id, request_id, req.prompt, "dev-user-id",
               (req.metadata or {}).get("project_id", "personal"))
    return {"ok": True, "task": task.model_dump()}


@router.get("")
async def list_tasks(
    status: str | None = None,
    limit: int = 50,
    include_active_logs: bool = False,
    active_log_limit: int = 30,
) -> dict:
    tasks = TASK_STORE.list(status, limit, include_active_logs, active_log_limit)
    return {"tasks": [t.model_dump() for t in tasks]}


@router.get("/{task_id}")
async def get_task(task_id: str, include_logs: bool = False):
    t = TASK_STORE.get(task_id, include_logs=include_logs)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"task": t.model_dump()}


@router.get("/{task_id}/approvals")
async def task_approvals(task_id: str):
    if TASK_STORE.get(task_id) is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    items = [a.public() for a in approval_engine.for_task(task_id)]
    return {"task_id": task_id, "count": len(items), "approvals": items}


@router.get("/{task_id}/logs")
async def task_logs(task_id: str, limit: int = 200):
    if TASK_STORE.get(task_id) is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"task_id": task_id, "logs": [x.model_dump() for x in TASK_STORE.logs(task_id, limit)]}


@router.get("/{task_id}/receipt")
async def task_receipt(task_id: str):
    """Work receipt derived from real task/log/cost/approval state.

    Returns 404 if the task is unknown. Receipts are non-fake — every field
    is sourced from the live in-memory stores. Durable SQLite persistence
    is the next layer; today the receipt is reconstructable on demand.
    """
    # Live rebuild first (authoritative while the task is in memory); fall
    # back to the durable SQLite snapshot if the in-memory task is gone
    # (e.g. after a Vance Core restart).
    receipt = build_receipt(task_id)
    if receipt is None:
        from app.services.receipt_store import RECEIPT_STORE
        receipt = RECEIPT_STORE.get(task_id)
    if receipt is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"receipt": receipt}


@router.get("/{task_id}/timeline")
async def task_timeline(task_id: str):
    """Agent-visibility lifecycle timeline (received → routed → risk → provider →
    approval → executed → receipt → memory). Real evidence only; 404 if unknown."""
    from app.services.task_timeline import build_timeline
    tl = build_timeline(task_id)
    if tl is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return tl


@router.get("/{task_id}/stream")
async def task_sse(task_id: str):
    def snapshot():
        t = TASK_STORE.get(task_id)
        return t.model_dump() if t else None

    return StreamingResponse(
        task_stream(task_id, snapshot),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post("/{task_id}/cancel")
async def cancel_task(task_id: str):
    # Stop any in-flight browser run for this task (kills the MCP child tree),
    # then mark the task cancelled. Honest: a cancelled task never claims success.
    from app.services.browser_cancel import BROWSER_CANCEL
    browser = BROWSER_CANCEL.cancel(task_id)
    t = TASK_STORE.update(task_id, status="cancelled", status_reason="user_cancelled")
    return {"ok": True, "browser_run": browser, "task": t.model_dump() if t else None}


@router.post("/{task_id}/pause")
async def pause_task(task_id: str):
    cur = TASK_STORE.get(task_id)
    if cur is None or cur.status not in {"running", "queued"}:
        return JSONResponse({"detail": "conflict"}, status_code=409)
    t = TASK_STORE.update(task_id, status="pause_requested")
    return {"ok": True, "task": t.model_dump() if t else None}


_REDISPATCHABLE = {"failed", "interrupted", "cost_capped", "cancelled"}


def _redispatch(old: BackendTask, *, reason_prefix: str) -> BackendTask:
    """Real re-dispatch: a FRESH task carrying the old prompt + metadata (new
    request id), actually handed to the engine. The old task stays terminal
    and honest; lineage is recorded on both sides."""
    request_id = f"req_{uuid.uuid4().hex}"
    meta = dict(old.metadata_json or {})
    meta["request_id"] = request_id
    meta["retry_of"] = old.id
    new = BackendTask(
        title=old.title,
        description=getattr(old, "description", "") or "",
        user_prompt=old.user_prompt,
        status_reason=f"{reason_prefix}:{old.id}",
        metadata_json=meta,
        state_json={"request_id": request_id},
    )
    TASK_STORE.create(new)
    HUB.register_owner(request_id, "dev-user-id", task_id=new.id)
    TASK_STORE.add_log(old.id, "info", f"re-dispatched as {new.id}")
    TASK_STORE.add_log(new.id, "info", f"{reason_prefix} of {old.id}")
    spawn_task(new.id, request_id, old.user_prompt or "", "dev-user-id",
               meta.get("project_id", "personal"))
    return new


@router.post("/{task_id}/resume")
async def resume_task(task_id: str):
    cur = TASK_STORE.get(task_id)
    if cur is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    # Interrupted tasks (backend restart) get a REAL re-dispatch: a fresh
    # engine run of the same prompt, not a status flip that goes nowhere.
    if cur.status == "interrupted":
        new = _redispatch(cur, reason_prefix="resume_of")
        return {"ok": True, "task": new.model_dump(), "resume_of": cur.id}
    if cur.status not in {"paused", "pause_requested"}:
        return JSONResponse({"detail": "conflict"}, status_code=409)
    t = TASK_STORE.update(task_id, status="running")
    return {"ok": True, "task": t.model_dump() if t else None}


@router.post("/{task_id}/retry")
async def retry_task(task_id: str):
    cur = TASK_STORE.get(task_id)
    if cur is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    if cur.status not in _REDISPATCHABLE:
        return JSONResponse({"detail": "conflict"}, status_code=409)
    new = _redispatch(cur, reason_prefix="retry_of")
    return {"ok": True, "task": new.model_dump(), "retry_of": cur.id}


@router.post("/{task_id}/approve")
async def approve_task(task_id: str):
    if TASK_STORE.get(task_id) is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    t = TASK_STORE.update(task_id, status="running", status_reason="approved")
    return {"ok": True, "task": t.model_dump() if t else None}


@router.delete("/{task_id}")
async def delete_task(task_id: str):
    cur = TASK_STORE.get(task_id)
    if cur is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    if cur.status not in {"succeeded", "failed", "cancelled", "interrupted"}:
        return JSONResponse({"detail": "conflict"}, status_code=409)
    TASK_STORE.delete(task_id)
    return {"ok": True}
