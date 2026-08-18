"""Scheduling routes — local, approval-gated, DRY-RUN-ONLY (JWT).

POST   /api/v3/schedule            create a scheduled task (records intent)
GET    /api/v3/schedule            list scheduled tasks
POST   /api/v3/schedule/{id}/dry_run   show what WOULD run — executes nothing
DELETE /api/v3/schedule/{id}       remove a scheduled task

There is intentionally no "run now / execute" endpoint this sprint: Vance never
fires scheduled actions unattended. A real run would pass through the approval
engine + task engine like any other action.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import scheduler as _scheduler

router = APIRouter(prefix="/api/v3/schedule")


def _sched():
    """Resolve the current scheduler singleton at call-time (so a test that
    swaps/reloads the module is honored by routes + executor consistently)."""
    return _scheduler.SCHEDULER


@router.get("")
async def list_schedules(_p: Principal = Depends(require_principal)) -> dict:
    items = [t.public() for t in _sched().list()]
    return {"count": len(items), "schedules": items, "executor_running": False}


@router.post("")
async def create_schedule(body: dict = Body(...),
                          principal: Principal = Depends(require_principal)):
    try:
        t = _sched().create(
            name=str((body or {}).get("name", "")),
            prompt=str((body or {}).get("prompt", "")),
            every=str((body or {}).get("every", "once")),
            approval_required=bool((body or {}).get("approval_required", True)),
            user_id=principal.user_id,
            scope=(body or {}).get("scope"),
        )
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=400)
    return {"ok": True, "schedule": t.public()}


@router.post("/{schedule_id}/dry_run")
async def dry_run(schedule_id: str, _p: Principal = Depends(require_principal)):
    plan = _sched().dry_run(schedule_id)
    if plan is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "plan": plan}


@router.get("/status")
async def schedule_status(_p: Principal = Depends(require_principal)) -> dict:
    return _sched().status()


@router.get("/runs")
async def schedule_runs(schedule_id: str = "", limit: int = 50,
                        _p: Principal = Depends(require_principal)) -> dict:
    runs = _sched().runs(schedule_id or None, limit=limit)
    return {"count": len(runs), "runs": runs}


@router.post("/{schedule_id}/pause")
async def pause_schedule(schedule_id: str,
                         _p: Principal = Depends(require_principal)):
    t = _sched().pause(schedule_id, True)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "schedule": t.public()}


@router.post("/{schedule_id}/resume")
async def resume_schedule(schedule_id: str,
                          _p: Principal = Depends(require_principal)):
    t = _sched().pause(schedule_id, False)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "schedule": t.public()}


@router.patch("/{schedule_id}/scope")
async def set_schedule_scope(schedule_id: str, body: dict = Body(...),
                             _p: Principal = Depends(require_principal)):
    """Set or clear the Governor scope grant on a schedule. Body: {"scope":
    {...}} to grant, {"scope": null} to revert to the text-only sandbox."""
    t = _sched().set_scope(schedule_id, (body or {}).get("scope"))
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "schedule": t.public()}


@router.post("/{schedule_id}/run_now")
async def run_now(schedule_id: str, _p: Principal = Depends(require_principal)):
    """Manually fire one scheduled job through the SANDBOX (safe: no payment,
    no real sends, safe-text-only; actions are deferred to approval). Works
    regardless of the live flag — but it can never perform a risky action."""
    from app.services.scheduler_live import LIVE_EXECUTOR
    receipt = LIVE_EXECUTOR.run_now(schedule_id)
    if receipt is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "receipt": receipt}


@router.delete("/{schedule_id}")
async def delete_schedule(schedule_id: str,
                          _p: Principal = Depends(require_principal)) -> dict:
    return {"ok": _sched().delete(schedule_id)}


def _next_local_ts(hour: int, minute: int) -> float:
    """Next local occurrence of hour:minute (today if still ahead, else
    tomorrow)."""
    import time as _t
    now = _t.time()
    lt = _t.localtime(now)
    candidate = _t.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday,
                           int(hour), int(minute), 0,
                           lt.tm_wday, lt.tm_yday, -1))
    if candidate <= now:
        candidate += 86400.0
    return candidate


@router.post("/seed-flagship")
async def seed_flagship(principal: Principal = Depends(require_principal)) -> dict:
    """Idempotently seed the flagship pitch workflows (Nightshift data).

    W1/W2 become scoped daily schedules, W4 a scoped Downloads watcher; W3
    ships in the playbook catalog. Existing entries (matched by name) are
    skipped, so calling this twice never duplicates. Seeding writes DATA
    only: nothing fires until the live flags and scopes flag are on.
    """
    import json as _json
    import os as _os

    data_path = _os.path.join(
        _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__))),
        "data", "flagship_workflows.json")
    try:
        with open(data_path, encoding="utf-8") as fh:
            seeds = _json.load(fh)
    except Exception as exc:  # noqa: BLE001 — honest failure, no partial lies
        return JSONResponse({"detail": f"seed data unreadable: {type(exc).__name__}"},
                            status_code=500)

    created: list[dict] = []
    skipped: list[str] = []

    existing_schedules = {t.name for t in _sched().list()}
    for s in seeds.get("schedules", []):
        name = str(s.get("name", "")).strip()
        if not name:
            continue
        if name in existing_schedules:
            skipped.append(name)
            continue
        t = _sched().create(
            name=name, prompt=str(s.get("prompt", "")),
            every=str(s.get("every", "daily")),
            next_run_ts=_next_local_ts(s.get("at_hour", 7), s.get("at_minute", 0)),
            approval_required=True, user_id=principal.user_id,
            scope=s.get("scope"),
        )
        created.append({"kind": "schedule", "id": t.id, "name": t.name})

    from app.services import triggers as _triggers
    existing_triggers = {t.name for t in _triggers.STORE.list()}
    for tr in seeds.get("triggers", []):
        name = str(tr.get("name", "")).strip()
        if not name:
            continue
        if name in existing_triggers:
            skipped.append(name)
            continue
        cfg = dict(tr.get("config") or {})
        if tr.get("watch_downloads"):
            cfg.setdefault("source_path",
                           _os.path.join(_os.path.expanduser("~"), "Downloads"))
        t = _triggers.STORE.create(
            name=name, type=str(tr.get("type", "manual")),
            target_prompt=str(tr.get("target_prompt", "")),
            config=cfg, enabled=True, user_id=principal.user_id,
            scope=tr.get("scope"),
        )
        created.append({"kind": "trigger", "id": t.id, "name": t.name})

    return {"ok": True, "created": created, "skipped": skipped,
            "playbook": "workforce-builder ships in the playbook catalog",
            "note": ("data only: fires require VANCE_SCHEDULER_LIVE_ENABLED / "
                     "VANCE_TRIGGERS_LIVE_ENABLED + VANCE_AUTONOMY_SCOPES_ENABLED")}
