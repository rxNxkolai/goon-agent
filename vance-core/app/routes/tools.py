"""Vance tool registry view — `GET /api/v3/tools/list` (JWT).

A Vance-owned projection of the tool surface: category, risk level,
required permission, and the OpenClaw source mapping
(OPENCLAW_CAPABILITY_MAP §4). It deliberately does NOT expose the raw
OpenClaw `/tools/invoke` path or the operator credential — only the
Vance abstraction the frontend may render. `scaffolded` = the Vance
wrapper module is not built yet (lands in Phase 9).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.auth import Principal, require_principal
from app.config import dev_native_tools_enabled

router = APIRouter(prefix="/api/v3/tools")

# Vance tool registry view. `openclaw_source` is informational only — the
# raw HTTP invoke path/credential is never exposed here. `source` records
# whether a tool runs via OpenClaw or the guarded native fallback.
_REGISTRY = [
    {"id": "open_notepad", "category": "desktop", "risk": "safe",
     "required_permission": "can_open_apps",
     "source": "openclaw_session (product) / vance_native_guarded (DEV-ONLY)",
     "openclaw_source": "openclaw session/agent loop",
     "product_routing": "openclaw_session", "dev_only_native": True,
     "status": "available",
     "note": "product tasks route to the OpenClaw session; native path is a "
             "dev-only diagnostic (VANCE_DEV_NATIVE_TOOLS), never product"},
    {"id": "type_text", "category": "desktop", "risk": "safe",
     "required_permission": "can_open_apps",
     "source": "openclaw_session (product) / vance_native_guarded (DEV-ONLY)",
     "openclaw_source": "openclaw session/agent loop",
     "product_routing": "openclaw_session", "dev_only_native": True,
     "status": "available",
     "note": "dev-only native diagnostic; product path is OpenClaw session"},
    {"id": "files_read", "category": "files", "risk": "safe",
     "required_permission": "can_read_files", "openclaw_source": "fs.read",
     "status": "scaffolded"},
    {"id": "files_write", "category": "files", "risk": "medium",
     "required_permission": "can_write_files", "openclaw_source": "fs.write/edit",
     "status": "scaffolded"},
    {"id": "browser", "category": "browser", "risk": "medium",
     "required_permission": "can_browse_web",
     "openclaw_source": "browser (managed profile default)", "status": "scaffolded"},
    {"id": "web_search", "category": "web", "risk": "safe",
     "required_permission": "can_browse_web", "openclaw_source": "web_search",
     "status": "scaffolded"},
    {"id": "agent_reach_research", "category": "web", "risk": "medium",
     "required_permission": "can_browse_web",
     "openclaw_source": "none — user-installed agent-reach CLI (consent-gated)",
     "consent_gated": True, "status": "available",
     "note": "optional web/social research via the user-installed agent-reach "
             "CLI; DISABLED by default, runs only after explicit consent in "
             "Connections (some platforms use social-account cookies)"},
    {"id": "shell_guarded", "category": "shell", "risk": "high",
     "required_permission": "exec.approval", "openclaw_source": "exec + exec.approval.*",
     "status": "scaffolded"},
    {"id": "gmail_create_draft", "category": "comms", "risk": "high",
     "required_permission": "can_send_email",
     "openclaw_source": "vance google adapter (draft-first)", "status": "scaffolded"},
    {"id": "screenshot", "category": "desktop", "risk": "safe",
     "required_permission": "can_take_screenshots", "openclaw_source": "browser/exec",
     "status": "scaffolded"},
    {"id": "payment", "category": "payment", "risk": "blocked",
     "required_permission": "BLOCKED",
     "openclaw_source": "none — payment_guard hard-block (Phase 6)",
     "status": "unavailable"},
]


@router.get("/list")
async def list_tools(_p: Principal = Depends(require_principal)) -> dict:
    return {
        "count": len(_REGISTRY),
        "tools": _REGISTRY,
        "native_fallback": {
            "enabled_for_dev_only": dev_native_tools_enabled(),
            "product_routing": False,
            "note": "native desktop = dev diagnostic only; product path is "
                    "the OpenClaw session/agent loop",
        },
    }
