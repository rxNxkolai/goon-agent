"""Prompt-assist TEXT transforms (composer one-tap rewrites).

`POST /api/v3/text/transform` takes a user's TYPED composer draft and returns an
improved version of the SAME text. It is a thin, synchronous, low-risk text
path: it runs the on-device Ollama model directly (the same adapter `local_text`
uses) with a per-mode transform system prompt and returns ``{ok, text}``.

It is NOT the heavy task/agent loop and NEVER runs browser/tool/payment/email
actions. It is honest by construction:

  * When no local model is reachable (flag off, daemon down, or no model pulled)
    it returns ``{"ok": false, "reason": "no_local_model"}`` and NEVER fabricates
    text or silently falls back to a cloud provider.
  * On any local error it returns ``{"ok": false, "reason": "..."}`` with the
    original draft untouched (the caller keeps the user's text).

Modes (small, useful set):
  * ``rewrite``  -- clearer and more polished, same meaning.
  * ``simplify`` -- plainer, simpler words and shorter sentences.
  * ``specific`` -- add concrete detail and light structure.
  * ``shorter``  -- tighten; remove filler, keep the point.

Wire into main.py with::

    from app.routes import text as text_routes
    app.include_router(text_routes.router)
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from fastapi.concurrency import run_in_threadpool

from app.auth import Principal, require_principal

router = APIRouter(prefix="/api/v3/text")

# Per-mode transform system prompts. Each instructs the model to return ONLY the
# rewritten draft (no preface, no quotes, no commentary) so the result can drop
# straight back into the composer. House style note (no em dashes) is included
# so transformed copy stays on-brand.
_MODE_PROMPTS: dict[str, str] = {
    "rewrite": (
        "You improve a short message a user is about to send. Rewrite it to be "
        "clearer, more polished, and well phrased while keeping the original "
        "meaning, intent, and language. Do not answer it, do not add new "
        "information, do not add a greeting or sign-off. Do not use em dashes. "
        "Return ONLY the rewritten message with no quotes and no commentary."
    ),
    "simplify": (
        "You simplify a short message a user is about to send. Rewrite it in "
        "plainer language: simpler words and shorter sentences, same meaning and "
        "intent, same language. Do not answer it, do not add new information. Do "
        "not use em dashes. Return ONLY the simplified message with no quotes and "
        "no commentary."
    ),
    "specific": (
        "You make a short message a user is about to send more specific. Rewrite "
        "it to add concrete detail and light structure so the intent is precise "
        "and actionable, keeping the original meaning and language. Do not invent "
        "facts the user could not have meant; where a useful detail is clearly "
        "implied, make it explicit. Do not answer it. Do not use em dashes. "
        "Return ONLY the rewritten message with no quotes and no commentary."
    ),
    "shorter": (
        "You tighten a short message a user is about to send. Rewrite it to be "
        "shorter: remove filler and redundancy while keeping the point, meaning, "
        "and language. Do not answer it, do not add new information. Do not use "
        "em dashes. Return ONLY the shortened message with no quotes and no "
        "commentary."
    ),
}

# Cap on input size so a paste of a huge document cannot stall the quick path.
_MAX_CHARS = 8000


def _transform(text: str, mode: str) -> dict:
    """Run one local text transform. Pure + synchronous (called off the event
    loop via run_in_threadpool). Honest: no local model -> no_local_model; never
    fabricates and never falls back to a cloud provider."""
    system = _MODE_PROMPTS[mode]

    # Import lazily so the module stays import-light and mirrors local_text.
    from app.services.providers.ollama_provider import OLLAMA_PROVIDER

    res = OLLAMA_PROVIDER.complete({"tier": "T1", "prompt": text, "system": system})
    if res.get("ok"):
        out = (res.get("text") or "").strip()
        if not out:
            # Reachable model returned nothing usable: honest, keep user's text.
            return {"ok": False, "reason": "empty_result",
                    "detail": "the local model returned an empty rewrite"}
        return {"ok": True, "text": out, "mode": mode,
                "provider": "ollama", "model": res.get("model")}

    # Map the adapter's disabled/unreachable/no-model failures to one honest,
    # caller-friendly reason. The composer disables the control on this signal.
    reason = res.get("reason", "ollama_error")
    if reason in ("ollama_disabled", "ollama_unreachable", "ollama_no_model"):
        return {"ok": False, "reason": "no_local_model",
                "detail": ("no on-device model is available to improve text; "
                           "switch on a local model or add a model key")}
    return {"ok": False, "reason": reason,
            "detail": res.get("detail", "local text transform failed")}


@router.post("/transform")
async def transform(
    body: dict = Body(default={}),
    _p: Principal = Depends(require_principal),
) -> dict:
    """Improve the user's typed composer draft.

    Body:
        text: str   -- the current composer input (required, non-empty)
        mode: str   -- one of rewrite | simplify | specific | shorter

    Returns:
        {ok: true, text: "<improved draft>", mode, provider, model}
        {ok: false, reason: "empty_text" | "invalid_mode" | "no_local_model" |
                            "empty_result" | "ollama_error", detail: "..."}

    NEVER fabricates text and NEVER auto-sends. The frontend replaces the
    composer input with `text` for the user to review and send themselves.
    """
    body = body or {}
    text = str(body.get("text", "")).strip()
    mode = str(body.get("mode", "")).strip().lower()

    if not text:
        return {"ok": False, "reason": "empty_text",
                "detail": "there is no text to improve"}
    if mode not in _MODE_PROMPTS:
        return {"ok": False, "reason": "invalid_mode",
                "detail": f"'{mode}' is not a transform mode",
                "modes": list(_MODE_PROMPTS.keys())}
    if len(text) > _MAX_CHARS:
        return {"ok": False, "reason": "too_long",
                "detail": f"text is over {_MAX_CHARS} characters"}

    return await run_in_threadpool(_transform, text, mode)


@router.get("/status")
async def status(_p: Principal = Depends(require_principal)) -> dict:
    """Diagnostics: whether prompt-assist can run locally + the supported modes.

    `available` reflects the local adapter (flag on + daemon reachable + a usable
    model). The frontend uses this to disable the control with a clear tooltip
    rather than showing a dead button.
    """
    from app.services.providers.ollama_provider import status as _oll_status
    oll = _oll_status()
    return {
        "available": bool(oll.get("available")),
        "modes": list(_MODE_PROMPTS.keys()),
        "provider": "ollama",
        "reason": None if oll.get("available") else "no_local_model",
        "note": ("one-tap composer rewrites run on-device only; no cloud "
                 "fallback, never auto-sends"),
    }
