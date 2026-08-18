"""Local/eco TEXT routing endpoints (Slice A).

`POST /api/v3/llm/quick` runs a LOW-RISK text intent (summarize/plan_text/extract)
through the Vance provider abstraction with local-eligibility on: it uses the
local Ollama provider when available (flag on + daemon reachable + a usable
model), else falls back honestly to OpenClaw. NEVER fabricates output; never
runs browser/tool/payment/email actions.
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.services import local_text

router = APIRouter(prefix="/api/v3/llm")


@router.get("/status")
async def llm_status(_p: Principal = Depends(require_principal)) -> dict:
    return local_text.status()


@router.post("/quick")
async def llm_quick(body: dict = Body(...),
                    _p: Principal = Depends(require_principal)):
    intent = str((body or {}).get("intent", "")).strip()
    prompt = str((body or {}).get("prompt", ""))
    mode = (body or {}).get("mode")
    system = (body or {}).get("system")
    if not intent:
        return JSONResponse({"detail": "intent_required",
                             "eligible_intents": list(local_text.ELIGIBLE_INTENTS)},
                            status_code=400)
    return local_text.run_quick_text(intent, prompt, mode=mode, system=system)
