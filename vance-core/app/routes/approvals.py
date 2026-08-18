"""Approval routes — VANCE_CORE_API_CONTRACT §7 + SAFETY spec (JWT).

Two routers, one real store (`approval_engine`/`APPROVAL_STORE`):
  * `/api/v3/autonomy/*` — contract §7 native shape (pending + approve)
  * `/api/v3/approvals*` — richer Vance approval CRUD (list/pending/
    approve/deny)

Resolving an approval here wakes the paused task coroutine (it awaits in
the task engine). Nothing is auto-approved; deny ⇒ the action is NOT
performed.

Part 2 adds the Governor control surface on the autonomy router: status,
mode, pause-all and resume-all (the kill switch for unattended runs).
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.schemas.approvals import NativeApproveRequest
from app.services import approval_engine, autonomy_killswitch
from app.services.account_budget import ACCOUNT_BUDGET_GUARD, current_month
from app.services.approval_policy import APPROVAL_POLICY
from app.services.autonomy_scope import scopes_enabled

# Contract §7 native router.
router = APIRouter(prefix="/api/v3/autonomy")
# Richer Vance approvals router.
approvals_router = APIRouter(prefix="/api/v3/approvals")


def _action_label(action_type: str) -> str:
    """Human-readable label for an approval card — never the raw snake_case
    action_type or the internal 'generic' placeholder."""
    labels = {
        "send_email": "Send email", "post_content": "Post content",
        "submit_form": "Submit form", "calendar_invite": "Send calendar invite",
        "change_shared_calendar": "Change shared calendar",
        "delete_file": "Delete file", "overwrite_file": "Overwrite file",
        "dangerous_shell": "Run a command",
        "expose_external": "Share sensitive data",
        "draft_email": "Draft email", "calendar_draft": "Draft calendar event",
        "compose_text": "Draft text", "open_app": "Open app",
    }
    label = labels.get(action_type)
    if label:
        return label
    if action_type.startswith("browser_"):
        return "Browser: " + action_type[len("browser_"):].replace("_", " ")
    cleaned = (action_type or "").replace("_", " ").strip()
    if not cleaned or cleaned == "generic":
        return "Action"
    return cleaned[:1].upper() + cleaned[1:]


def _native_shape(a) -> dict:
    pp = a.proposed_payload or {}
    # For browser actions, surface the bare action class + domain so the UI can
    # offer a scoped "trust this action" promote (only for safe classes — the
    # trust store still refuses forbidden classes server-side).
    action_class = (a.action_type[len("browser_"):]
                    if a.action_type.startswith("browser_") else None)
    # Human-readable label: prefer the one the task engine stored, else derive.
    action_label = pp.get("action_label") or _action_label(a.action_type)
    return {"id": a.id, "task_id": a.task_id,
            "kind": "draft" if a.action_type.startswith("draft") else "generic",
            "payload": {"action_type": a.action_type,
                        "action_label": action_label,
                        "title": a.title or action_label,
                        "summary": a.summary, "risk_level": a.risk_level,
                        "destination": a.destination,
                        "domain": pp.get("domain"),
                        "action_class": action_class,
                        # The FE shows the "Edit then run" verb only when there
                        # are editable fields. We surface the whitelist + the
                        # current proposed payload so the form can prefill and
                        # send back just the edited fields on approve.
                        "editable_fields": a.editable_fields,
                        "proposed_payload": pp},
            "created_at": a.created_at}


@router.get("/pending_approvals")
async def pending_approvals(_p: Principal = Depends(require_principal)) -> dict:
    return {"approvals": [_native_shape(a) for a in approval_engine.list_pending()]}


@router.post("/approve/{approval_id}")
async def native_approve(approval_id: str, req: NativeApproveRequest,
                         _p: Principal = Depends(require_principal)):
    decision = "approve" if req.decision == "approve" else "deny"
    # Edits only ride along on approve; on deny they are ignored by the store.
    a = approval_engine.resolve(approval_id, decision,
                                note="via /autonomy/approve", edits=req.edits)
    if a is None:
        return JSONResponse({"detail": "not_found_or_closed"}, status_code=404)
    return {"ok": True, "id": approval_id, "state": a.status.upper()}


# --- Governor control surface -------------------------------------------------
@router.get("/status")
async def autonomy_status(_p: Principal = Depends(require_principal)) -> dict:
    """Approval-policy mode + kill switch + scope feature flag, one view."""
    policy = APPROVAL_POLICY.status()
    payload = {"mode": policy["current_mode"],
               "supported_modes": policy["supported_future_modes"],
               "scopes_enabled": scopes_enabled(),
               "killswitch": autonomy_killswitch.status()}
    # Additive: month spend vs the account cap, present ONLY when a real cap
    # is configured (VANCE_ACCOUNT_MONTHLY_CAP_USD > 0). The desktop spend
    # ring keys off this field's existence: no cap, no ring, nothing faked.
    # "local" matches the account id the engine records against.
    if ACCOUNT_BUDGET_GUARD.enabled:
        payload["account_budget"] = {
            "month": current_month(),
            "month_usd": round(ACCOUNT_BUDGET_GUARD.month_total("local"), 4),
            "cap_usd": ACCOUNT_BUDGET_GUARD.cap_usd,
        }
    return payload


@router.post("/mode")
async def set_autonomy_mode(body: dict = Body(default={}),
                            _p: Principal = Depends(require_principal)):
    """Set the approval-policy mode. Validates against the supported set;
    hard gates (payment, blocked, budget) stay authoritative in every mode."""
    mode = str(body.get("mode", "")).strip().lower()
    try:
        APPROVAL_POLICY.set_mode(mode)  # type: ignore[arg-type]
    except ValueError:
        return JSONResponse(
            {"detail": "unsupported_mode",
             "supported": APPROVAL_POLICY.status()["supported_future_modes"]},
            status_code=400)
    return {"ok": True, "mode": APPROVAL_POLICY.mode()}


@router.post("/pause-all")
async def autonomy_pause_all(body: dict = Body(default={}),
                             _p: Principal = Depends(require_principal)) -> dict:
    """Kill switch ON: every unattended automation stops dispatching."""
    state = autonomy_killswitch.pause_all(str(body.get("reason") or "manual"))
    return {"ok": True, "killswitch": state}


@router.post("/resume-all")
async def autonomy_resume_all(_p: Principal = Depends(require_principal)) -> dict:
    """Kill switch OFF: unattended automations may dispatch again."""
    return {"ok": True, "killswitch": autonomy_killswitch.resume_all()}


@router.get("/nightshift-runs")
async def nightshift_runs(source_id: str = "", limit: int = 100,
                          _p: Principal = Depends(require_principal)) -> dict:
    """Persisted Nightshift dispatch ledger (survives restarts): every scoped
    automation outcome, content-free. Feeds the Activity digest and the soak
    report. Includes a small summary (counts by status + dispatched today)."""
    from app.services.run_automation import automation_runs
    runs = automation_runs(source_id or None, limit=max(1, min(limit, 500)))
    by_status: dict[str, int] = {}
    for r in runs:
        by_status[r["status"]] = by_status.get(r["status"], 0) + 1
    import time as _t
    lt = _t.localtime()
    midnight = _t.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0,
                          lt.tm_wday, lt.tm_yday, -1))
    dispatched_today = sum(1 for r in runs
                           if r["status"] == "dispatched" and r["ts"] >= midnight)
    return {"count": len(runs), "runs": runs, "by_status": by_status,
            "dispatched_today": dispatched_today}


# --- richer Vance approvals --------------------------------------------------
@approvals_router.get("")
async def list_approvals(_p: Principal = Depends(require_principal)) -> dict:
    items = [a.public() for a in approval_engine.APPROVAL_STORE.list_all()]
    return {"count": len(items), "approvals": items}


@approvals_router.get("/pending")
async def list_pending(_p: Principal = Depends(require_principal)) -> dict:
    items = [a.public() for a in approval_engine.list_pending()]
    return {"count": len(items), "approvals": items}


@approvals_router.post("/{approval_id}/approve")
async def approve(approval_id: str, body: dict = Body(default={}),
                  _p: Principal = Depends(require_principal)):
    a = approval_engine.resolve(approval_id, "approve", note=body.get("note"),
                                edits=body.get("edits"))
    if a is None:
        return JSONResponse({"detail": "not_found_or_closed"}, status_code=404)
    return {"ok": True, "approval": a.public()}


@approvals_router.post("/{approval_id}/deny")
async def deny(approval_id: str, body: dict = Body(default={}),
               _p: Principal = Depends(require_principal)):
    a = approval_engine.resolve(approval_id, "deny", note=body.get("note"))
    if a is None:
        return JSONResponse({"detail": "not_found_or_closed"}, status_code=404)
    return {"ok": True, "approval": a.public()}
