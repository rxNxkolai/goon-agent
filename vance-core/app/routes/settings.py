"""Settings + BYOK model-key routes — /api/v3/settings (JWT).

GET    ""                -> {settings:<non-secret prefs>, model_key:<masked>}
PUT    ""                -> update non-secret prefs, return them
POST   /model-key        -> set + persist the key + os.environ, restart gateway
                            best-effort; return masked status + applied bool
DELETE /model-key        -> clear the key; return masked status
POST   /model-key/test   -> real cheap probe; {ok, reason, provider}

The key is request-body -> .env -> os.environ. It is NEVER logged, NEVER
returned, NEVER persisted to settings.json. Responses are masked (last4 only).
All routes require_principal; the backend stays localhost-bound.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.auth import Principal, require_principal
from app.schemas.settings import (
    ModelKeyStatus,
    PrefsView,
    SetModelKeyRequest,
    SetModelKeyResponse,
    SettingsView,
    TestKeyRequest,
    TestKeyResponse,
    UpdatePrefsRequest,
)
from app.services.user_settings import SETTINGS

router = APIRouter(prefix="/api/v3/settings")


@router.get("")
async def get_settings(_p: Principal = Depends(require_principal)) -> SettingsView:
    return SettingsView(
        settings=PrefsView(**SETTINGS.get_settings()),
        model_key=ModelKeyStatus(**SETTINGS.model_key_status()),
    )


@router.put("")
async def update_settings(req: UpdatePrefsRequest,
                          _p: Principal = Depends(require_principal)) -> PrefsView:
    patch = req.model_dump(exclude_none=True)
    return PrefsView(**SETTINGS.update_settings(patch))


@router.post("/model-key")
async def set_model_key(req: SetModelKeyRequest,
                        _p: Principal = Depends(require_principal)):
    try:
        status = SETTINGS.set_model_credentials(
            provider=req.provider,
            api_key=req.api_key,
            base_url=req.base_url,
            model=req.model,
        )
    except ValueError as exc:
        # Redact: ValueError messages here are validation strings (no secret).
        return JSONResponse({"detail": str(exc)}, status_code=400)

    # Best-effort: respawn the OpenClaw gateway so it inherits the new key.
    applied = False
    note = ""
    try:
        from app.services.openclaw_supervisor import SUPERVISOR
        await SUPERVISOR.restart()
        applied = True
    except Exception:  # noqa: BLE001 — never surface a key in an error
        applied = False
        note = "saved; restart OpenClaw to apply"

    return SetModelKeyResponse(
        ok=True, applied=applied, note=note,
        model_key=ModelKeyStatus(**status),
    )


@router.delete("/model-key")
async def clear_model_key(_p: Principal = Depends(require_principal)) -> ModelKeyStatus:
    return ModelKeyStatus(**SETTINGS.clear_model_key())


@router.post("/model-key/test")
async def test_model_key(req: TestKeyRequest | None = None,
                         _p: Principal = Depends(require_principal)) -> TestKeyResponse:
    req = req or TestKeyRequest()
    result = SETTINGS.test_credentials(
        provider=req.provider,
        api_key=req.api_key,
        base_url=req.base_url,
    )
    return TestKeyResponse(**result)
