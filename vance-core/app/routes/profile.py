"""Profile / persona endpoints (USER.md + PERSONA.md).

GET returns both markdown files (user-authored, not secrets). PUT writes either.
Char-bounded; hot-reloaded on every read.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services.profile import PROFILE

router = APIRouter(prefix="/api/v3/profile")


@router.get("")
async def get_profile(_p: Principal = Depends(require_principal)) -> dict:
    return PROFILE.all()


@router.get("/status")
async def profile_status(_p: Principal = Depends(require_principal)) -> dict:
    return PROFILE.status()


@router.put("")
async def put_profile(body: dict = Body(...),
                      _p: Principal = Depends(require_principal)):
    results = {}
    if "user_md" in (body or {}):
        results["user"] = PROFILE.write("user", str(body["user_md"]))
    if "persona_md" in (body or {}):
        results["persona"] = PROFILE.write("persona", str(body["persona_md"]))
    if not results:
        return JSONResponse({"detail": "user_md_or_persona_md_required"}, status_code=400)
    return {"ok": all(r.get("ok") for r in results.values()), "written": results}
