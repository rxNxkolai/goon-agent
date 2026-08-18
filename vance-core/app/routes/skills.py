"""Skills routes — read-only Vance-native skill registry (JWT).

GET /api/v3/skills/list      — list available skills (metadata only)
GET /api/v3/skills/{id}      — one skill's metadata

Read-only: no endpoint executes a skill or returns a prompt body. Skill
invocation happens through the normal /chat + task engine path (with approvals),
never here.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services.skills_registry import SKILLS_REGISTRY

router = APIRouter(prefix="/api/v3/skills")


@router.get("/list")
async def list_skills(_p: Principal = Depends(require_principal)) -> dict:
    skills = [s.public() for s in SKILLS_REGISTRY.list()]
    status = SKILLS_REGISTRY.status()
    return {"count": len(skills), "skills": skills, "read_only": True,
            "user_dir_configured": status["user_dir_configured"]}


@router.get("/{skill_id}")
async def get_skill(skill_id: str, _p: Principal = Depends(require_principal)):
    s = SKILLS_REGISTRY.get(skill_id)
    if s is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"skill": s.public()}
