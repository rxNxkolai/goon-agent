"""Capability-pack import routes (capability T2d).

POST   /api/v3/import            import one pack at {path}: classify + parse +
                                 validate + security-scan + risk-score, and
                                 REGISTER it unless the risk is BLOCK. A BLOCK
                                 pack is returned with reasons and is NOT
                                 registered (defense in depth — the service
                                 refuses to copy it too).
GET    /api/v3/import/registry   list registered packs (safe metadata).
GET    /api/v3/import/status     registry status (counts, packs dir).
DELETE /api/v3/import/{id}       remove a registered pack + its copied files.

All endpoints require an authenticated principal. The pipeline is honest: a bad
or malicious pack never fabricates a success and never crashes the route. The
three UI paths (Electron drag-drop, directory picker, AI-agent importer) all
funnel a filesystem {path} to POST /api/v3/import — they are built later.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal


def _svc():
    """Resolve the import service lazily so a test that reloads it (to bind a
    temp packs dir via env) is picked up rather than a stale import reference.
    Mirrors the workforce routes' lazy executor resolution."""
    from app.services import skill_import as _import
    return _import


router = APIRouter(prefix="/api/v3/import")


@router.post("")
async def import_one(payload: dict = Body(default={}),
                     _p: Principal = Depends(require_principal)):
    """Import a single pack. Body: {"path": "<filesystem path>"}.

    Returns the risk + registry entry on success; for a BLOCK pack returns
    ok=true, registered=false with the scan reasons (and no entry). 400 only for
    a missing path; everything else is an honest 200 result body."""
    path = str((payload or {}).get("path", "")).strip()
    if not path:
        return JSONResponse({"ok": False, "reason": "no_path",
                             "detail": "body must include a filesystem path"},
                            status_code=400)
    # The pipeline does bounded filesystem reads + a copy; run it off the loop.
    result = await run_in_threadpool(_svc().import_pack, path)
    return result


@router.get("/registry")
async def list_registry(_p: Principal = Depends(require_principal)) -> dict:
    entries = _svc().REGISTRY.list()
    return {"ok": True, "count": len(entries), "packs": entries}


@router.get("/status")
async def import_status(_p: Principal = Depends(require_principal)) -> dict:
    return _svc().status()


@router.delete("/{pack_id}")
async def delete_pack(pack_id: str, _p: Principal = Depends(require_principal)):
    removed = await run_in_threadpool(_svc().REGISTRY.remove, pack_id)
    if removed is None:
        return JSONResponse({"ok": False, "reason": "not_found"},
                            status_code=404)
    return {"ok": True, "removed": removed}
