"""Workforce orchestration routes (JWT).

GET    /api/v3/workforce            list teams
POST   /api/v3/workforce            create a team from {objective} (deterministic plan)
GET    /api/v3/workforce/status     registry status (honest: runtime availability)
GET    /api/v3/workforce/{id}       one team
POST   /api/v3/workforce/{id}/run     USER-INITIATED execution against the model
GET    /api/v3/workforce/{id}/output  real per-role text + file deliverables
POST   /api/v3/workforce/{id}/cancel  cancel a team

Planning is deterministic and runs no model. Roles stay planned/needs_model
until a funded model or local Ollama executes them. Execution is USER-INITIATED
through POST /run (never unattended): it runs each role against the configured
model and records the REAL text the model produced. If no model is reachable
(no BYOK key and Ollama unreachable) the run returns ran=false with an honest
reason and no role is marked done. No fake success, ever. Payments are blocked,
no real sends, no messaging; file writes are confined to the team workspace.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import workforce as _workforce


def _exec():
    """Resolve the executor module lazily so a test that reloads it (to bind a
    temp workspace) is picked up rather than a stale import reference."""
    from app.services import workforce_executor as _executor
    return _executor

router = APIRouter(prefix="/api/v3/workforce")


@router.get("")
async def list_teams(_p: Principal = Depends(require_principal)) -> dict:
    items = [t.public() for t in _workforce.WORKFORCE.list()]
    return {"count": len(items), "teams": items}


@router.post("")
async def create_team(body: dict = Body(...),
                      _p: Principal = Depends(require_principal)):
    try:
        t = _workforce.WORKFORCE.create(
            objective=str((body or {}).get("objective", "")))
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=400)
    return {"ok": True, "team": t.public()}


# Static path BEFORE the /{team_id} param route so "status" is not captured.
@router.get("/status")
async def workforce_status(_p: Principal = Depends(require_principal)) -> dict:
    return _workforce.WORKFORCE.status()


@router.get("/{team_id}")
async def get_team(team_id: str, _p: Principal = Depends(require_principal)):
    t = _workforce.WORKFORCE.get(team_id)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "team": t.public()}


@router.post("/{team_id}/run")
async def run_team(team_id: str, _p: Principal = Depends(require_principal)):
    """User-initiated execution. Runs each role against the configured model and
    records the real text it produced. Honest: ran=false (no role marked done)
    when no model is reachable. The blocking model calls run in a threadpool so
    the event loop is never held."""
    if _workforce.WORKFORCE.get(team_id) is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return await run_in_threadpool(_exec().EXECUTOR.run, team_id)


@router.get("/{team_id}/output")
async def team_output(team_id: str, _p: Principal = Depends(require_principal)):
    """Real per-role text + file deliverables (with content) for a finished run.
    404 for an unknown team; never fabricates output."""
    out = _exec().EXECUTOR.output(team_id)
    if out is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return out


@router.post("/{team_id}/cancel")
async def cancel_team(team_id: str, _p: Principal = Depends(require_principal)):
    t = _workforce.WORKFORCE.cancel(team_id)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "team": t.public()}
