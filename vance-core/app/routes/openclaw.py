"""OpenClaw status + bridge approvals — VANCE_CORE_API_CONTRACT §7 (JWT).

`/api/v3/openclaw/status` is a Vance-owned aggregate (supervisor + HTTP
probe + WS state). It NEVER exposes the operator token, the raw `/v1/*`
or `/tools/invoke` path, or upstream auth material — only Vance's
abstracted health view. Bridge approve/pending bind to OpenClaw
`exec.approval.*` over WS; full risk-classified flow lands in Phase 6.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from app.auth import Principal, require_principal
from app.schemas.approvals import BridgeApproveRequest
from app.services.openclaw_http import OPENCLAW_HTTP
from app.services.openclaw_ws import OPENCLAW_WS
from app.services.runtime import STATE

router = APIRouter(prefix="/api/v3/openclaw")


@router.get("/status")
async def openclaw_status(_p: Principal = Depends(require_principal)) -> dict:
    oc = STATE.openclaw
    http_status = await OPENCLAW_HTTP.status()
    ws_status = OPENCLAW_WS.status()
    from app.services.openclaw_supervisor import SUPERVISOR

    da = ws_status.get("device_auth") or {}
    return {
        "supervisor": {
            "status": oc.status,
            "port": oc.port,
            "detail": oc.detail,
            "last_probe_ts": oc.last_probe_ts,
        },
        "gateway_build": {
            # which OpenClaw the supervisor actually runs (no secrets)
            "active_gateway_path": str(SUPERVISOR._dir) if SUPERVISOR._dir else None,
            "active_gateway_version": ws_status.get("server_version"),
            "adopted": SUPERVISOR._adopted,
        },
        "device_auth_summary": {
            "mode": da.get("mode"),
            "identity_type": da.get("identity_type"),
            "has_paired_operator_token": da.get("has_paired_operator_token"),
            "scopes_present": da.get("scopes_present"),
            "has_operator_write": da.get("has_operator_write"),
            "pairing_strategy_used": da.get("mode"),
            "last_pairing_error": da.get("reason") if not da.get("ok") else None,
            "trace": da.get("trace"),
        },
        "http": http_status,  # base_url shown; NO token, NO raw invoke path
        "ws": ws_status,
        "session": _session_status(),
        "bridge_enabled": True,
    }


def _session_status() -> dict:
    from app.services.openclaw_session import OPENCLAW_SESSION

    return OPENCLAW_SESSION.status()


def _names(payload: Any, *keys: str) -> list[str]:
    """Pull a tool/name list out of a WS payload without echoing internals."""
    if not isinstance(payload, dict):
        return []
    for k in keys:
        v = payload.get(k)
        if isinstance(v, list):
            out = []
            for item in v:
                if isinstance(item, str):
                    out.append(item)
                elif isinstance(item, dict):
                    n = item.get("name") or item.get("id") or item.get("toolName")
                    if isinstance(n, str):
                        out.append(n)
            return sorted(set(out))
    return []


@router.get("/tools")
async def openclaw_tools(_p: Principal = Depends(require_principal)) -> dict:
    """Tool-catalog diagnostics (no secrets, no raw invoke path/token).

    Explains exactly why HTTP `/tools/invoke {tool:"exec"}` 404s and what
    OpenClaw actually exposes over WS vs HTTP.
    """
    cat = await OPENCLAW_WS.tools_catalog()
    eff = await OPENCLAW_WS.tools_effective()
    nodes = await OPENCLAW_WS.node_list()
    sessions = await OPENCLAW_WS.sessions_list()
    models = await OPENCLAW_WS.models_list()

    ws_catalog = _names(cat.get("payload"), "tools", "catalog", "items") if cat.get("ok") else []
    ws_effective = _names(eff.get("payload"), "tools", "effective", "items") if eff.get("ok") else []

    # Verified from pinned OpenClaw source (src/security/dangerous-tools.ts).
    http_denied = ["exec", "spawn", "shell", "fs_write", "fs_delete", "fs_move",
                   "apply_patch", "sessions_spawn", "sessions_send", "cron",
                   "gateway", "nodes", "whatsapp_login"]

    return {
        "root_cause": {
            "symptom": "HTTP POST /tools/invoke {tool:'exec'} -> 404 Tool not available: exec",
            "reason": "exec is in OpenClaw DEFAULT_GATEWAY_HTTP_TOOL_DENY "
                      "(src/security/dangerous-tools.ts) — denied on the HTTP "
                      "surface by design (immediate-RCE protection). Not an "
                      "auth/connectivity issue.",
            "http_denied_tools": http_denied,
            "ws_single_invoke_method_exists": False,
            "real_openclaw_desktop_path": "autonomous LLM agent loop "
                "(sessions.create/sessions.send | agent | chat.send) — deferred "
                "(model credits + non-deterministic; out of this sprint scope)",
        },
        "openclaw_ws": {
            "connected": OPENCLAW_WS.status()["connected"],
            "catalog_count": len(ws_catalog),
            "catalog_sample": ws_catalog[:40],
            "effective_count": len(ws_effective),
            "exec_in_ws_catalog": "exec" in ws_catalog,
            "models_ok": bool(models.get("ok")),
            "models_sample": _names(models.get("payload"), "models", "items")[:10],
            "nodes": _names(nodes.get("payload"), "nodes", "items") if nodes.get("ok") else [],
            "sessions_count": len(_names(sessions.get("payload"), "sessions", "items"))
            if sessions.get("ok") else 0,
        },
        "openclaw_http": {
            "invoke_surface": "POST /tools/invoke (INTERNAL — never proxied)",
            "denied_tools": http_denied,
            "note": "desktop/exec intentionally NOT available here",
        },
        "vance_tools": {
            "open_notepad": {"source": "vance_native_guarded", "status": "available",
                             "reason": "OpenClaw exec HTTP-denied; WS has no "
                             "deterministic single-tool invoke"},
            "type_text": {"source": "vance_native_guarded", "status": "available"},
            "exec_arbitrary": {"source": "none", "status": "blocked",
                               "reason": "no raw shell exposed by Vance"},
            "payment": {
                "source": "none",
                "status": "blocked",
                "payment_policy": {
                    "execution_enabled": False,
                    "reason": "payment policy engine pending",
                    "future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
                },
            },
        },
    }


@router.get("/tools-surface")
async def openclaw_tools_surface(
    session_key: str | None = None,
    _p: Principal = Depends(require_principal),
) -> dict:
    """Diagnostics: per-session and global tool availability surface.

    Pass ?session_key=<key> to get the effective tool inventory for a live
    session via tools.effective {sessionKey}. Without it, returns global
    catalog only + log scan. NO raw tokens/prompts/frames in the response.
    """
    from app.services.openclaw_session import OPENCLAW_SESSION

    surface = await OPENCLAW_SESSION.tools_surface(session_key=session_key)
    last_run = (OPENCLAW_SESSION.status().get("last_session_run") or {})
    last_event_names: list = last_run.get("observed_event_names", [])
    tool_events = [n for n in last_event_names if "tool" in str(n).lower()]
    sess_status = OPENCLAW_SESSION.status()
    surface["payment_policy"] = {
        "execution_enabled": False,
        "reason": "payment policy engine pending",
        "future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
    }
    surface["approval_policy"] = {
        "current_mode": "strict",
        "supported_future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
    }
    surface["tool_execution"] = {
        "provider": sess_status.get("model_provider"),
        "model": sess_status.get("selected_model"),
        "transport": "sse",
        "session_tool_ever_observed": surface.get("session_tool_ever_observed", False),
        "last_tool_event_count": len(tool_events),
        "last_tool_event_names": tool_events,
        "openai_responses_ws_available": False,
        "function_calling_available": bool(tool_events) if last_event_names else "unknown",
        "anthropic_tools_available": bool(tool_events) if last_event_names else "unknown",
    }
    return surface


@router.get("/pending")
async def bridge_pending(_p: Principal = Depends(require_principal)) -> dict:
    res = await OPENCLAW_WS.pending_approvals()
    if not res.get("ok"):
        # Non-fatal: frontend treats as "no pending / endpoint degraded".
        return {"pending": [], "degraded": True,
                "reason": (res.get("error") or {}).get("message", "ws unavailable")}
    payload = res.get("payload") or {}
    items = payload.get("approvals") or payload.get("pending") or []
    return {"pending": items}


@router.post("/approve")
async def bridge_approve(req: BridgeApproveRequest,
                         _p: Principal = Depends(require_principal)) -> dict:
    res = await OPENCLAW_WS.resolve_approval(req.approvalId, req.approved, req.reason)
    if not res.get("ok"):
        return {"resolved": False,
                "message": (res.get("error") or {}).get("message", "resolve failed")}
    return {"resolved": True, "message": "approval resolved via OpenClaw bridge"}


@router.post("/reconnect")
async def bridge_reconnect(_p: Principal = Depends(require_principal)) -> dict:
    """Stop and restart the OpenClaw WS client.

    Used after a gateway restart (e.g. plugin config change) when the WS
    connection has dropped and needs to be re-established without a full
    Vance Core restart.
    """
    await OPENCLAW_WS.stop()
    await OPENCLAW_WS.start()
    return {"ok": True, "message": "OpenClaw WS reconnect initiated"}


@router.post("/gateway-restart")
async def gateway_restart(_p: Principal = Depends(require_principal)) -> dict:
    """Kill the current gateway process (adopted or supervised) and spawn a
    fresh one so plugin/config changes (e.g. enabling duckduckgo) take effect.

    Safe: kills only the local loopback gateway started or adopted by Vance.
    Does NOT touch auth, scopes, or operator token — the supervisor generates
    a new session token and re-pairs via the same device identity.
    """
    import subprocess
    import sys

    from app.services.openclaw_supervisor import SUPERVISOR
    from app.services.openclaw_ws import OPENCLAW_WS as _WS

    # Step 1: stop WS client so it doesn't keep retrying the dying gateway.
    await _WS.stop()

    # Step 2: kill the current gateway process.
    # For adopted gateways STATE.openclaw.pid is None; find by port instead.
    pid = STATE.openclaw.pid
    if not pid and sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["netstat", "-ano"],
                text=True,
                stderr=subprocess.DEVNULL,
            )
            for line in out.splitlines():
                if f":{SUPERVISOR.port}" in line and "LISTENING" in line:
                    parts = line.split()
                    if parts:
                        candidate = parts[-1]
                        if candidate.isdigit():
                            pid = int(candidate)
                            break
        except Exception:
            pass
    killed_pid = None
    if pid:
        try:
            if sys.platform == "win32":
                subprocess.run(
                    ["taskkill", "/PID", str(pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            else:
                import os as _os
                _os.kill(pid, 9)
            killed_pid = pid
        except Exception:
            pass

    # Step 3: clear adopted flag so supervisor will _spawn (not re-adopt).
    SUPERVISOR._adopted = False
    SUPERVISOR._proc = None

    # Step 4: restart supervisor (stop cancels watch task; start spawns fresh).
    await SUPERVISOR.restart()

    # Step 5: reconnect WS to the new gateway.
    await _WS.start()

    return {
        "ok": True,
        "killed_pid": killed_pid,
        "new_status": STATE.openclaw.status,
        "new_detail": STATE.openclaw.detail,
        "message": "Gateway restarted; WS reconnected.",
    }
