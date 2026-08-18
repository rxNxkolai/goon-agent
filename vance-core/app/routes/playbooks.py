"""Playbook routes, installable templates for the autonomous vision (JWT).

GET    /api/v3/playbooks               list the seeded playbooks
GET    /api/v3/playbooks/{id}          one playbook
POST   /api/v3/playbooks/{id}/install  create a PAUSED, dry-run trigger; return plan
POST   /api/v3/playbooks/{id}/uninstall remove the created trigger

Installing starts nothing: it creates a paused, dry-run trigger and returns the
honest ``needs`` list (a funded model, sign-in, a budget). Connectors are an
optional fast path; every playbook also carries a connectorless computer-use
path. Payments are hard-blocked by design.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import playbooks as _playbooks

router = APIRouter(prefix="/api/v3/playbooks")


@router.get("")
async def list_playbooks(_p: Principal = Depends(require_principal)) -> dict:
    items = [p.public() for p in _playbooks.PLAYBOOKS.list()]
    return {"count": len(items), "playbooks": items}


@router.get("/{playbook_id}")
async def get_playbook(playbook_id: str,
                       _p: Principal = Depends(require_principal)):
    pb = _playbooks.PLAYBOOKS.get(playbook_id)
    if pb is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return pb.public()


@router.post("/{playbook_id}/install")
async def install_playbook(playbook_id: str, _body: dict = Body(default=None),
                           principal: Principal = Depends(require_principal)):
    result = _playbooks.PLAYBOOKS.install(playbook_id, user_id=principal.user_id)
    if not result.get("installed"):
        return JSONResponse({"detail": result.get("reason", "not_found"),
                             **result}, status_code=404)
    return result


@router.post("/{playbook_id}/uninstall")
async def uninstall_playbook(playbook_id: str, _body: dict = Body(default=None),
                             principal: Principal = Depends(require_principal)):
    result = _playbooks.PLAYBOOKS.uninstall(playbook_id, user_id=principal.user_id)
    if not result.get("uninstalled"):
        return JSONResponse({"detail": result.get("reason", "not_found"),
                             **result}, status_code=404)
    return result
