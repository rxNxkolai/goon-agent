"""SKILL.md procedural-layer routes — read-only, mode-aware (JWT).

GET /api/v3/skill-layer/list        — discovered skills (mode-aware metadata)
GET /api/v3/skill-layer/search?q=   — search skills by name/description/tool
GET /api/v3/skill-layer/status      — layer status (format, count, safety)
GET /api/v3/skill-layer/{id}        — one skill's full metadata

Read-only: no endpoint executes a skill or returns a secret file. Simple mode
hides the machinery (friendly summary); Dev/Your-Own see the full tool mapping.
The active VanceMode is used by default; an explicit ?mode= overrides for tools.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services.skill_layer import SKILL_LAYER

router = APIRouter(prefix="/api/v3/skill-layer")


def _mode(override: str = "") -> str:
    if override in ("simple", "dev", "your_own"):
        return override
    from app.config import vance_mode
    return vance_mode()


@router.get("/list")
async def list_skills(mode: str = "", _p: Principal = Depends(require_principal)) -> dict:
    m = _mode(mode)
    skills = SKILL_LAYER.list(mode=m)
    return {"count": len(skills), "mode": m, "skills": skills,
            "read_only": True}


@router.get("/search")
async def search_skills(q: str = "", mode: str = "",
                        _p: Principal = Depends(require_principal)) -> dict:
    m = _mode(mode)
    skills = SKILL_LAYER.search(q, mode=m)
    return {"count": len(skills), "mode": m, "query": q, "skills": skills}


@router.get("/status")
async def skill_layer_status(_p: Principal = Depends(require_principal)) -> dict:
    return SKILL_LAYER.status()


@router.get("/{skill_id}")
async def get_skill(skill_id: str, mode: str = "",
                    _p: Principal = Depends(require_principal)):
    s = SKILL_LAYER.get(skill_id, mode=_mode(mode) if mode else "dev")
    if s is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"skill": s}
