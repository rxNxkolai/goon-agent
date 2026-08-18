"""Desktop computer-use operator routes (capability T2a).

All endpoints are gated:
  * server-side BETA flag (config.desktop_operator_beta_enabled), default OFF,
    so the operator can be killed remotely;
  * a usable vision model (BYOK or local), else an honest needs_model;
  * every action requires an explicit approve before it executes.
Honest states, never a fabricated success.
"""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool

from app import config
from app.auth import Principal, require_principal
from app.services import desktop_operator as _op

router = APIRouter(prefix="/api/v3/desktop")


def _status_payload() -> dict:
    enabled = config.desktop_operator_beta_enabled()
    model_ok, model_label = _op.model_available()
    return {
        "enabled": enabled,
        "deps_available": _op.deps_available(),
        "model_available": model_ok,
        "model": model_label,
        "visibility": config.desktop_execution_visibility(),
        "max_actions": config.desktop_max_actions(),
        "reason": None if enabled else "beta_disabled",
    }


@router.get("/status")
async def status(_p: Principal = Depends(require_principal)) -> dict:
    return _status_payload()


@router.get("/screenshot")
async def screenshot(_p: Principal = Depends(require_principal)) -> dict:
    if not config.desktop_operator_beta_enabled():
        return {"enabled": False, "reason": "beta_disabled"}
    try:
        return {"enabled": True, "screen_b64": await run_in_threadpool(_op.capture_screen)}
    except _op.DesktopOperatorUnavailable as e:
        return {"enabled": True, "reason": e.reason, "detail": e.detail}


@router.post("/task")
async def plan_task(payload: dict = Body(default={}),
                    _p: Principal = Depends(require_principal)) -> dict:
    if not config.desktop_operator_beta_enabled():
        return {"enabled": False, "reason": "beta_disabled"}
    model_ok, _ = _op.model_available()
    if not model_ok:
        return {"enabled": True, "reason": "needs_model"}
    instruction = str(payload.get("instruction", "")).strip()
    if not instruction:
        return {"enabled": True, "reason": "no_instruction"}
    try:
        planned = await run_in_threadpool(
            _op.OPERATOR.plan_action, instruction, payload.get("screen_b64")
        )
        return {"enabled": True, "ok": True, "requires_approval": True, **planned}
    except _op.DesktopOperatorUnavailable as e:
        return {"enabled": True, "reason": e.reason, "detail": e.detail}
    except ValueError as e:
        return {"enabled": True, "ok": False, "reason": str(e)}


@router.post("/{action_id}/approve")
async def approve_action(action_id: str, _p: Principal = Depends(require_principal)) -> dict:
    if not config.desktop_operator_beta_enabled():
        return {"enabled": False, "reason": "beta_disabled"}
    try:
        result = await run_in_threadpool(_op.OPERATOR.execute_approved, action_id)
        return {"enabled": True, **result}
    except KeyError as e:
        return {"enabled": True, "ok": False, "reason": str(e).strip('"')}
    except RuntimeError as e:
        return {"enabled": True, "ok": False, "reason": str(e)}
    except _op.DesktopOperatorUnavailable as e:
        return {"enabled": True, "reason": e.reason, "detail": e.detail}


@router.post("/{action_id}/reject")
async def reject_action(action_id: str, _p: Principal = Depends(require_principal)) -> dict:
    return {
        "enabled": config.desktop_operator_beta_enabled(),
        "rejected": _op.OPERATOR.reject(action_id),
    }
