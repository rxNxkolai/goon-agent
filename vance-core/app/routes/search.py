"""Web search route — POST /api/v3/search (JWT).

Runs the OpenClaw `web_search` tool through the Vance wrapper, records a
BackendTask + durable receipt for every search (so it shows in history and is
auditable), and returns normalized results. Honest disabled/unavailable when the
gateway is off — never fake results, never a scraper. GET /status reports
availability for the diagnostics/setup UI.
"""

from __future__ import annotations

import time

from fastapi import APIRouter, Body, Depends

from app.auth import Principal, require_principal
from app.config import agent_reach_enabled
from app.schemas.tasks import BackendTask
from app.services.task_store import TASK_STORE
from app.services.web_search import WEB_SEARCH

router = APIRouter(prefix="/api/v3/search")


@router.get("/status")
async def search_status(_p: Principal = Depends(require_principal)) -> dict:
    return WEB_SEARCH.status()


# ── Agent-Reach research: CONSENT-GATED runtime flag ──────────────────────────
# Agent-Reach shells the user's installed CLI and several of its platform
# backends use the user's social-account cookies (account-ban risk). So it is
# DISABLED BY DEFAULT and only runs after an explicit user consent action. This
# runtime flag is flipped by the Connections UI toggle WITHOUT a server restart
# (an env var alone needs a restart). VANCE_AGENT_REACH_ENABLED is the env-level
# default/override applied at boot. Mirrors the R15 assign-permission flag.
_agent_reach_consent = {"granted": agent_reach_enabled()}


def agent_reach_consent_granted() -> bool:
    """Runtime consent state for Agent-Reach research (default OFF unless the env
    override is set). Read by app.services.research_agent_reach before any run."""
    return bool(_agent_reach_consent["granted"])


@router.get("/agent-reach/consent")
async def get_agent_reach_consent(_p: Principal = Depends(require_principal)) -> dict:
    return {"granted": agent_reach_consent_granted()}


@router.post("/agent-reach/consent")
async def set_agent_reach_consent(body: dict = Body(...),
                                  _p: Principal = Depends(require_principal)) -> dict:
    granted = bool((body or {}).get("granted", False))
    _agent_reach_consent["granted"] = granted
    return {"granted": granted}


@router.get("/agent-reach/status")
async def agent_reach_status(_p: Principal = Depends(require_principal)) -> dict:
    """Honest provider status: CLI installed? consent granted? which platforms are
    up (parsed from `agent-reach doctor --json`)? Never runs a search."""
    from app.services.research_agent_reach import RESEARCH_AGENT_REACH
    return RESEARCH_AGENT_REACH.status()


@router.post("/agent-reach")
async def agent_reach_search(body: dict = Body(...),
                            principal: Principal = Depends(require_principal)) -> dict:
    """Consent-gated research via the Agent-Reach CLI. Refuses with an honest
    reason until consent is granted in Connections; never fabricates results."""
    from app.services.research_agent_reach import RESEARCH_AGENT_REACH

    query = str((body or {}).get("query", "")).strip()
    platform = str((body or {}).get("platform", "web")).strip().lower() or "web"
    limit = (body or {}).get("limit", 5)

    task = BackendTask(
        title=f"research: {query[:56]}", user_prompt=f"[agent-reach:{platform}] {query}",
        risk_tier="medium",
        metadata_json={"kind": "agent_reach_search", "platform": platform,
                       "user_id": principal.user_id},
    )
    TASK_STORE.create(task)
    TASK_STORE.add_log(task.id, "tool",
                       f"agent_reach platform={platform} query={query[:160]} limit={limit}")

    result = await RESEARCH_AGENT_REACH.search(query, platform=platform, limit=limit)

    ok = bool(result.get("ok"))
    TASK_STORE.add_log(task.id, "info",
                       f"agent_reach ok={ok} reason={result.get('reason')} "
                       f"count={result.get('count', 0)}")
    TASK_STORE.update(
        task.id,
        status="succeeded" if ok else "failed",
        status_reason=f"agent_reach_{result.get('reason') or ('ok' if ok else 'unknown')}",
        finished_at=time.time(),
        result_summary=(f"{result.get('count', 0)} result(s) for '{query[:80]}'"
                        if ok else result.get("message", "Agent-Reach unavailable")),
        # executed=True ONLY on a real result so receipt evidence is honest.
        state_json={"agent_reach": True, "executed": ok, "platform": platform,
                    "reason": result.get("reason")},
    )

    try:
        from app.services.receipt_builder import build_receipt
        from app.services.receipt_store import RECEIPT_STORE
        rec = build_receipt(task.id)
        if rec is not None:
            RECEIPT_STORE.save(rec)
    except Exception:  # noqa: BLE001
        pass

    return {"task_id": task.id, **result}


@router.post("")
async def search(body: dict = Body(...),
                 principal: Principal = Depends(require_principal)) -> dict:
    query = str((body or {}).get("query", "")).strip()
    limit = (body or {}).get("limit", 5)

    task = BackendTask(
        title=f"search: {query[:64]}", user_prompt=f"[web_search] {query}",
        risk_tier="low",
        metadata_json={"kind": "web_search", "user_id": principal.user_id},
    )
    TASK_STORE.create(task)
    TASK_STORE.add_log(task.id, "tool", f"web_search query={query[:160]} limit={limit}")

    result = await WEB_SEARCH.search(query, limit=limit)

    ok = bool(result.get("ok"))
    TASK_STORE.add_log(task.id, "info",
                       f"web_search status={result.get('status')} count={result.get('count', 0)}")
    TASK_STORE.update(
        task.id,
        status="succeeded" if ok else "failed",
        status_reason=f"web_search_{result.get('status', 'unknown')}",
        finished_at=time.time(),
        result_summary=(f"{result.get('count', 0)} result(s) for '{query[:80]}'"
                        if ok else result.get("reason", "web_search unavailable")),
        # executed=True ONLY on a real result so receipt evidence is honest.
        state_json={"web_search": True, "executed": ok,
                    "search_status": result.get("status")},
    )

    # Durable receipt (best-effort).
    try:
        from app.services.receipt_builder import build_receipt
        from app.services.receipt_store import RECEIPT_STORE
        rec = build_receipt(task.id)
        if rec is not None:
            RECEIPT_STORE.save(rec)
    except Exception:  # noqa: BLE001
        pass

    return {"task_id": task.id, **result}
