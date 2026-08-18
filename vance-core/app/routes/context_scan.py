"""Context scanning routes (capability T2e).

POST /api/v3/context/scan     -- trigger a scan (body: ScanScope fields;
                                  full mode requires {confirm: true})
GET  /api/v3/context/status   -- manifest summary + current scope
GET  /api/v3/context/deny-list -- effective SYSTEM_DENY + user additions

All endpoints require a valid Principal (Bearer dev-token in dev mode).

Wire into main.py with:

    from app.routes import context_scan as _context_scan
    app.include_router(_context_scan.router)
"""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool

from app.auth import Principal, require_principal
from app.services import context_scan as _cs

router = APIRouter(prefix="/api/v3/context")

# ---------------------------------------------------------------------------
# POST /scan
# ---------------------------------------------------------------------------

@router.post("/scan")
async def run_scan(
    payload: dict = Body(default={}),
    _p: Principal = Depends(require_principal),
) -> dict:
    """Start a context scan.

    Body fields (all optional):
        mode: "full" | "folders" | "manual"  (default: "folders")
        included_paths: list[str]
        deny_additions: list[str]
        file_type_filter: list[str]
        max_file_size_kb: int                 (default: 500)
        extract_mode: "full" | "summary" | "metadata_only"  (default: "full")
        confirm: bool                         (required for mode="full")

    Full mode without {confirm: true} returns:
        {"needs_consent": true, "message": "..."}
    """
    payload = payload or {}
    confirm = bool(payload.get("confirm", False))

    try:
        scope = _cs.ScanScope(
            mode=str(payload.get("mode", "folders")),
            included_paths=list(payload.get("included_paths") or []),
            deny_additions=list(payload.get("deny_additions") or []),
            file_type_filter=list(payload.get("file_type_filter") or []),
            max_file_size_kb=int(payload.get("max_file_size_kb") or 500),
            extract_mode=str(payload.get("extract_mode") or "full"),
        )
    except (ValueError, TypeError) as exc:
        return {"ok": False, "reason": "invalid_scope", "detail": str(exc)}

    result = await run_in_threadpool(_cs.scan, scope, confirm=confirm)
    if result.get("needs_consent"):
        return result
    return {"ok": True, **result}


# ---------------------------------------------------------------------------
# GET /status
# ---------------------------------------------------------------------------

@router.get("/status")
async def status(_p: Principal = Depends(require_principal)) -> dict:
    """Manifest summary and store availability."""
    return await run_in_threadpool(_cs.scan_status)


# ---------------------------------------------------------------------------
# GET /deny-list
# ---------------------------------------------------------------------------

@router.get("/deny-list")
async def deny_list(_p: Principal = Depends(require_principal)) -> dict:
    """Return the effective deny list.

    system_deny is always present and non-removable.
    user_additions shows any additions from the last scan body.
    """
    return {
        "system_deny": _cs.SYSTEM_DENY,
        "user_additions": [],   # static view; scan call determines additions
        "effective": _cs.effective_deny_list(),
    }
