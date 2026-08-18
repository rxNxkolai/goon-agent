"""Agents v3 — VANCE_CORE_API_CONTRACT §6 (JWT).

Baseline runtime registry (the 6 Vance agents) in the exact `BackendAgent`
shape `useAgents`/`agentsApi` expects. This is NOT multi-agent
orchestration — it is the seedable registry the frontend renders and the
later phases enforce policy against.
"""

from __future__ import annotations

import threading
import time

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.schemas.agents import BackendAgent, seed_agents

router = APIRouter(prefix="/api/v3/agents")

_lock = threading.Lock()
_agents: dict[str, BackendAgent] = {}


def _ensure_seeded() -> None:
    with _lock:
        if not _agents:
            for a in seed_agents():
                _agents[a.id] = a


@router.get("")
async def list_agents(seed_if_empty: bool = True,
                      _p: Principal = Depends(require_principal)) -> dict:
    if seed_if_empty:
        _ensure_seeded()
    with _lock:
        agents = [a.model_dump() for a in _agents.values()]
    return {"count": len(agents), "agents": agents}


@router.post("")
async def create_agent(body: dict = Body(...),
                        _p: Principal = Depends(require_principal)) -> dict:
    _ensure_seeded()
    aid = body.get("id") or f"agent_{int(time.time())}"
    agent = BackendAgent(id=aid, name=body.get("name", aid),
                         role=body.get("role", "custom"),
                         description=body.get("description", ""))
    with _lock:
        _agents[aid] = agent
    return {"agent": agent.model_dump()}


@router.patch("/{agent_id}")
async def patch_agent(agent_id: str, body: dict = Body(...),
                      _p: Principal = Depends(require_principal)) -> dict:
    with _lock:
        a = _agents.get(agent_id)
        if a is None:
            return {"updated": False}
        for k, v in body.items():
            if hasattr(a, k):
                setattr(a, k, v)
        a.updated_at = time.time()
        return {"agent": a.model_dump()}


@router.delete("/{agent_id}")
async def delete_agent(agent_id: str,
                       _p: Principal = Depends(require_principal)) -> dict:
    with _lock:
        a = _agents.get(agent_id)
        if a is not None:
            a.archived = True
    return {"archived": True, "id": agent_id}


@router.post("/{agent_id}/default")
async def set_default(agent_id: str,
                      _p: Principal = Depends(require_principal)):
    with _lock:
        if agent_id not in _agents:
            return JSONResponse({"detail": "not_found"}, status_code=404)
        for a in _agents.values():
            a.is_default = a.id == agent_id
    return {"default_agent_id": agent_id}


# Standing permission: may Vance assign marketplace skills to agents on its own?
# The autonomous path (later) checks this before any unattended auto-assign.
# User-initiated assignment from the marketplace never needs this. Default OFF.
_auto_assign = {"granted": False}


@router.get("/assign-permission")
async def get_assign_permission(_p: Principal = Depends(require_principal)) -> dict:
    with _lock:
        return {"granted": bool(_auto_assign["granted"])}


@router.post("/assign-permission")
async def set_assign_permission(body: dict = Body(...),
                                _p: Principal = Depends(require_principal)) -> dict:
    granted = bool((body or {}).get("granted", False))
    with _lock:
        _auto_assign["granted"] = granted
    return {"granted": granted}


# Per-agent activity log (in-memory). The frontend (useAgents/agentsApi) fetches
# this on mount for every agent; without it the client floods the console with
# 404s and shows no "what this agent did" rows. Honest + empty by default.
_activity: dict[str, list[dict]] = {}


@router.get("/{agent_id}/activity")
async def list_activity(agent_id: str, limit: int = 10,
                        _p: Principal = Depends(require_principal)) -> dict:
    capped = max(1, min(int(limit or 10), 100))
    with _lock:
        items = list(_activity.get(agent_id, []))
    # Newest first, capped.
    return {"items": items[-capped:][::-1]}


@router.post("/{agent_id}/activity")
async def log_activity(agent_id: str, body: dict = Body(...),
                       _p: Principal = Depends(require_principal)) -> dict:
    entry = {
        "ts": time.time(),
        "kind": str((body or {}).get("kind", "note")),
        "summary": str((body or {}).get("summary", "")),
    }
    with _lock:
        _activity.setdefault(agent_id, []).append(entry)
        _activity[agent_id] = _activity[agent_id][-200:]
    return {"ok": True, "item": entry}
