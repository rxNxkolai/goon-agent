"""Tool Forge routes (JWT), Vance building its own tools.

GET    /api/v3/forge               list tools
POST   /api/v3/forge               create a draft tool
GET    /api/v3/forge/status        registry status (honest: runtime + gate)
GET    /api/v3/forge/{id}          one tool
PATCH  /api/v3/forge/{id}          edit a draft tool
POST   /api/v3/forge/{id}/register promote draft -> registered
POST   /api/v3/forge/{id}/run      GATED run (OpenClaw exec runtime only)
DELETE /api/v3/forge/{id}          delete a tool

The registry + governance are real and persisted. Running is GATED: authored
code never executes in-process, it runs only through an available OpenClaw
exec runtime, else the run returns ran:false, reason:"runtime_unavailable".
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import tool_builder as _forge

router = APIRouter(prefix="/api/v3/forge")


@router.get("")
async def list_tools(_p: Principal = Depends(require_principal)) -> dict:
    items = [t.public() for t in _forge.TOOL_BUILDER.list()]
    return {"count": len(items), "tools": items}


@router.post("")
async def create_tool(body: dict = Body(...),
                      principal: Principal = Depends(require_principal)):
    try:
        t = _forge.TOOL_BUILDER.create(
            name=str((body or {}).get("name", "")),
            description=str((body or {}).get("description", "")),
            input_schema=dict((body or {}).get("input_schema", {}) or {}),
            language=str((body or {}).get("language", "python")),
            code=str((body or {}).get("code", "")),
            created_by=principal.user_id,
        )
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=400)
    return {"ok": True, "tool": t.public()}


# Static path BEFORE the /{tool_id} param route so "status" is not captured.
@router.get("/status")
async def forge_status(_p: Principal = Depends(require_principal)) -> dict:
    return _forge.TOOL_BUILDER.status()


@router.get("/{tool_id}")
async def get_tool(tool_id: str, _p: Principal = Depends(require_principal)):
    t = _forge.TOOL_BUILDER.get(tool_id)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "tool": t.public()}


@router.patch("/{tool_id}")
async def patch_tool(tool_id: str, body: dict = Body(...),
                     _p: Principal = Depends(require_principal)):
    try:
        t = _forge.TOOL_BUILDER.patch(
            tool_id,
            name=(body or {}).get("name"),
            description=(body or {}).get("description"),
            input_schema=(body or {}).get("input_schema"),
            language=(body or {}).get("language"),
            code=(body or {}).get("code"),
        )
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=400)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "tool": t.public()}


@router.post("/{tool_id}/register")
async def register_tool(tool_id: str, _p: Principal = Depends(require_principal)):
    t = _forge.TOOL_BUILDER.register(tool_id)
    if t is None:
        return JSONResponse({"detail": "not_found"}, status_code=404)
    return {"ok": True, "tool": t.public()}


@router.post("/{tool_id}/run")
async def run_tool(tool_id: str, body: dict = Body(default={}),
                   _p: Principal = Depends(require_principal)):
    """GATED run. The service decides whether a runtime is reachable; if so we
    dispatch the exec through the OpenClaw exec runtime here (never in-process).
    Otherwise the honest ran:false result is returned unchanged."""
    args = dict((body or {}).get("args", {}) or {})
    result = _forge.TOOL_BUILDER.run(tool_id, args)
    if result.get("reason") != "runtime_dispatch":
        # not_found / not_registered / runtime_unavailable, return as-is (honest).
        return {"ok": result.get("ran", False), "result": result}

    # Runtime is live: request the exec through OpenClaw (owner single-tool
    # invoke). Risky real-world side effects still defer to approval downstream.
    # Prefer the code captured by the service's run() descriptor. If the tool was
    # concurrently deleted (no code available), fail honestly rather than
    # dispatching empty code and reporting a fabricated success.
    code = result.get("code")
    if code is None:
        tool = _forge.TOOL_BUILDER.get(tool_id)
        code = tool.code if tool is not None else None
    if not code:
        return {"ok": False, "result": {
            "ran": False, "reason": "tool_unavailable",
            "detail": "tool code not available at dispatch"}}
    try:
        from app.services.openclaw_http import OPENCLAW_HTTP
        invoke = await OPENCLAW_HTTP.tools_invoke(
            "exec",
            {"language": result["language"],
             "code": code,
             "args": args},
        )
    except Exception as exc:  # noqa: BLE001, never crash the route on runtime error
        return {"ok": False, "result": {
            "ran": False, "reason": "runtime_error",
            "detail": type(exc).__name__}}
    return {"ok": bool(invoke.ok), "result": {
        "ran": bool(invoke.ok), "reason": ("ok" if invoke.ok else "runtime_error"),
        "status_code": invoke.status_code, "error": invoke.error}}


@router.delete("/{tool_id}")
async def delete_tool(tool_id: str,
                      _p: Principal = Depends(require_principal)) -> dict:
    return {"ok": _forge.TOOL_BUILDER.delete(tool_id)}
