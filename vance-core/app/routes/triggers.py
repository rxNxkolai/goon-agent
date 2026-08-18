"""Trigger / event-system routes, what makes Vance loops EVENT-DRIVEN (JWT).

GET    /api/v3/triggers                list triggers (token never included)
GET    /api/v3/triggers/status         engine + sandbox status (honest dry-run flag)
GET    /api/v3/triggers/evaluate       dry-run: what WOULD fire now (executes nothing)
GET    /api/v3/triggers/runs           recent fire ledger (content-free receipts)
POST   /api/v3/triggers                create a trigger (returns webhook_token ONCE)
POST   /api/v3/triggers/{id}/pause     pause
POST   /api/v3/triggers/{id}/resume    resume
POST   /api/v3/triggers/{id}/fire      manual SANDBOX fire (always safe, flag-independent)
POST   /api/v3/triggers/{id}/webhook   inbound (NO principal; requires webhook_token)
DELETE /api/v3/triggers/{id}           remove

Honesty: a fire never performs payment, real sends, or messaging. Safe text runs
locally; anything riskier is recorded ``deferred`` and left for explicit approval.
The webhook entry point requires a matching per-trigger token and fires through
the exact same sandbox, an inbound POST can never do more than draft safe text.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import triggers as _triggers

router = APIRouter(prefix="/api/v3/triggers")


def _store():
    """Resolve the store singleton at call-time (so a test that reloads the
    module is honored consistently by routes + engine)."""
    return _triggers.STORE


@router.get("")
async def list_triggers(_p: Principal = Depends(require_principal)) -> dict:
    items = [t.public() for t in _store().list()]
    return {"count": len(items), "triggers": items}


@router.get("/status")
async def triggers_status(_p: Principal = Depends(require_principal)) -> dict:
    return _store().status()


@router.get("/evaluate")
async def evaluate_triggers(trigger_id: str = "",
                            _p: Principal = Depends(require_principal)) -> dict:
    """Pure dry-run: report what WOULD fire right now. Executes nothing."""
    return _triggers.evaluate(trigger_id or None)


@router.get("/runs")
async def triggers_runs(trigger_id: str = "", limit: int = 50,
                        _p: Principal = Depends(require_principal)) -> dict:
    runs = _store().runs(trigger_id or None, limit=limit)
    return {"count": len(runs), "runs": runs}


@router.post("")
async def create_trigger(body: dict = Body(...),
                         principal: Principal = Depends(require_principal)):
    try:
        t = _store().create(
            name=str((body or {}).get("name", "")),
            type=str((body or {}).get("type", "manual")),
            target_prompt=str((body or {}).get("target_prompt", "")),
            target_playbook_id=(body or {}).get("target_playbook_id"),
            config=(body or {}).get("config") or {},
            boundary_scope=(body or {}).get("boundary_scope") or {},
            enabled=bool((body or {}).get("enabled", True)),
            user_id=principal.user_id,
            scope=(body or {}).get("scope"),
        )
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=400)
    out = {"ok": True, "trigger": t.public()}
    # Return the full webhook token EXACTLY ONCE, on creation, so the caller can
    # wire the inbound URL. List/get views never include it again.
    if t.type == "webhook" and t.webhook_token:
        out["webhook_token"] = t.webhook_token
        out["webhook_path"] = f"/api/v3/triggers/{t.id}/webhook"
    return out


@router.post("/{trigger_id}/pause")
async def pause_trigger(trigger_id: str,
                        _p: Principal = Depends(require_principal)):
    t = _store().pause(trigger_id, True)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "trigger": t.public()}


@router.post("/{trigger_id}/resume")
async def resume_trigger(trigger_id: str,
                         _p: Principal = Depends(require_principal)):
    t = _store().pause(trigger_id, False)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "trigger": t.public()}


@router.patch("/{trigger_id}/scope")
async def set_trigger_scope(trigger_id: str, body: dict = Body(...),
                            _p: Principal = Depends(require_principal)):
    """Set or clear the Governor scope grant on a trigger. Body: {"scope":
    {...}} to grant, {"scope": null} to revert to the text-only sandbox."""
    t = _store().set_scope(trigger_id, (body or {}).get("scope"))
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "trigger": t.public()}


@router.post("/{trigger_id}/fire")
async def fire_trigger(trigger_id: str,
                       _p: Principal = Depends(require_principal)):
    """Manually fire ONE trigger through the SANDBOX (safe: no payment, no real
    sends, safe-text-only; actions deferred to approval). Works regardless of the
    live flag, it can never perform a risky action."""
    t = _store().get(trigger_id)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    receipt = _triggers.fire_trigger(t, source="manual")
    _store().record_run(trigger_id, status=receipt["status"],
                        executed=receipt["executed"], receipt=receipt)
    return {"ok": True, "receipt": receipt}


@router.post("/{trigger_id}/webhook")
async def inbound_webhook(trigger_id: str, body: dict = Body(default=None),
                          token: str = ""):
    """Inbound webhook entry, PUBLIC (no principal), gated by the per-trigger
    ``webhook_token`` (query ``?token=`` or JSON ``{"token": ...}``). A mismatch
    is rejected 401. On match it fires through the exact same SANDBOX as every
    other path, an inbound POST can never do more than draft safe text."""
    t = _store().get(trigger_id)
    if t is None or t.type != "webhook":
        return JSONResponse({"detail": "not_found"}, status_code=404)
    supplied = (token or (body or {}).get("token") or "").strip()
    matched = _store().by_webhook_token(supplied)
    if matched is None or matched.id != trigger_id:
        return JSONResponse(
            {"error": "invalid_token",
             "message": "Webhook token missing or does not match."},
            status_code=401)
    if not t.enabled or t.paused:
        return {"ok": True, "fired": False, "reason": "trigger_disabled_or_paused"}
    receipt = _triggers.fire_trigger(t, source="webhook")
    _store().record_run(trigger_id, status=receipt["status"],
                        executed=receipt["executed"], receipt=receipt)
    return {"ok": True, "fired": True, "receipt": receipt}


@router.delete("/{trigger_id}")
async def delete_trigger(trigger_id: str,
                         _p: Principal = Depends(require_principal)) -> dict:
    return {"ok": _store().delete(trigger_id)}
