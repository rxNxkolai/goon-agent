"""Serial orchestrator v1 endpoints (Slice B, flag-gated).

`POST /api/v3/orchestrator/run` decomposes a request into harmless text subtasks
and (when enabled) executes them serially, stopping at the first high-risk
subtask (approval interrupt). `dry_run` returns the plan without executing.
OFF by default (`VANCE_ORCHESTRATOR_ENABLED`); never runs sends/payments/actions.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import orchestrator

router = APIRouter(prefix="/api/v3/orchestrator")


@router.get("/status")
async def orchestrator_status(_p: Principal = Depends(require_principal)) -> dict:
    return orchestrator.status()


@router.post("/preview")
async def orchestrator_preview(body: dict = Body(...),
                               _p: Principal = Depends(require_principal)):
    """Plan-only preview — decomposes + annotates approval stops, executes
    NOTHING. Works regardless of the execution flag (planning is harmless)."""
    request = str((body or {}).get("request", "")).strip()
    if not request:
        return JSONResponse({"detail": "request_required"}, status_code=400)
    return orchestrator.preview(request, mode=(body or {}).get("mode"))


@router.post("/run")
async def orchestrator_run(body: dict = Body(...),
                           _p: Principal = Depends(require_principal)):
    request = str((body or {}).get("request", "")).strip()
    mode = (body or {}).get("mode")
    # Product-safe default: dry_run=True (preview). The caller must explicitly
    # pass dry_run=false to execute (and execution is still flag-gated).
    dry_run = bool((body or {}).get("dry_run", True))
    if not request:
        return JSONResponse({"detail": "request_required"}, status_code=400)
    return await orchestrator.run(request, mode=mode, dry_run=dry_run)
