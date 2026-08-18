"""OpenAI-compatible /v1 surface — Vance as an ElevenLabs Custom LLM.

This exposes the minimal OpenAI Chat Completions contract so ElevenLabs (or any
OpenAI-compatible Custom-LLM consumer) can use Vance as its LLM. It authenticates
with its OWN shared server key (`require_api_server_key`) — NOT the user JWT /
dev-token used by the rest of Vance Core.

Default-OFF: with `VANCE_API_SERVER_ENABLED` off (the default), the protected
endpoints return 404 (endpoint not available) — zero behavior change, no public
exposure. The server key is NEVER logged or returned.

ElevenLabs system tools (end_call, language_detection, transfer_to_agent,
transfer_to_number, skip_turn) are IGNORED in v1: if present in `tools` we answer
with honest text and never emit tool_calls — so no real phone transfer is ever
triggered. Tools are not executed through voice in v1 (documented blocker).
"""

from __future__ import annotations

import json
import time
import uuid
from typing import Any

from fastapi import APIRouter, Body, Depends
from fastapi.responses import StreamingResponse

from app.config import api_server_enabled, voice_gateway_enabled
from app.services import voice_gateway
from app.services.api_server_auth import require_api_server_key

router = APIRouter()

# ElevenLabs system tools that must NOT be executed in v1 (answer with text only).
_ELEVENLABS_SYSTEM_TOOLS = frozenset({
    "end_call", "language_detection", "transfer_to_agent",
    "transfer_to_number", "skip_turn",
})


@router.get("/v1/health")
def v1_health() -> dict[str, Any]:
    """Light, no-auth health probe for the /v1 surface. No secrets."""
    return {
        "status": "ok",
        "api_server_enabled": api_server_enabled(),
        "voice_gateway_enabled": voice_gateway_enabled(),
    }


def _estimate_tokens(text: str) -> int:
    """Cheap, deterministic token estimate (~4 chars/token). Usage is best-effort
    and never a billing source of truth."""
    return max(1, len(text or "") // 4)


def _detected_system_tools(tools: Any) -> list[str]:
    out: list[str] = []
    if not isinstance(tools, list):
        return out
    for t in tools:
        name = None
        if isinstance(t, dict):
            name = (t.get("function") or {}).get("name") if isinstance(
                t.get("function"), dict) else t.get("name")
        if name in _ELEVENLABS_SYSTEM_TOOLS:
            out.append(name)
    return out


@router.post("/v1/chat/completions")
def chat_completions(
    body: dict[str, Any] = Body(default_factory=dict),
    _auth: bool = Depends(require_api_server_key),
):
    """OpenAI Chat Completions — streaming or non-streaming.

    Accepts {model, messages, stream, temperature?, max_tokens?, tools?,
    user?/user_id?}. Bridges through `voice_gateway.complete` (honest text only).
    ElevenLabs system tools are ignored (no tool_calls emitted in v1).
    """
    model = str(body.get("model") or "vance-voice")
    messages = body.get("messages") or []
    if not isinstance(messages, list):
        messages = []
    stream = bool(body.get("stream"))
    user = body.get("user") or body.get("user_id")
    user = str(user) if user is not None else None
    phone = bool(body.get("phone") or body.get("phone_call"))
    session_id = (body.get("voice_session_id") or body.get("session_id")
                  or body.get("conversation_id"))
    session_id = str(session_id) if session_id else None

    # ElevenLabs system tools present? Note it (ignored — text-only answer).
    _ = _detected_system_tools(body.get("tools"))

    result = voice_gateway.complete(messages, user=user, phone=phone,
                                    session_id=session_id)
    reply_text = result["text"]

    created = int(time.time())
    completion_id = f"chatcmpl-{uuid.uuid4().hex}"

    if stream:
        return StreamingResponse(
            _sse_stream(completion_id, created, model, reply_text),
            media_type="text/event-stream",
        )

    prompt_tokens = sum(_estimate_tokens(str((m or {}).get("content") or ""))
                        for m in messages)
    completion_tokens = _estimate_tokens(reply_text)
    return {
        "id": completion_id,
        "object": "chat.completion",
        "created": created,
        "model": model,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": reply_text},
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
        },
        # Additive content-free metadata (OpenAI clients ignore unknown keys).
        "vance": {
            "required_approval": result["required_approval"],
            "privacy_level": result["privacy_level"],
            "provider": result["provider"],
        },
    }


def _chunk(completion_id: str, created: int, model: str, *,
           delta: dict[str, Any], finish_reason: str | None) -> str:
    obj = {
        "id": completion_id,
        "object": "chat.completion.chunk",
        "created": created,
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish_reason}],
    }
    return "data: " + json.dumps(obj, separators=(",", ":")) + "\n\n"


def _sse_stream(completion_id: str, created: int, model: str, text: str):
    """OpenAI chat.completion.chunk SSE stream → `data: {...}\\n\\n` … `[DONE]`."""
    # First chunk carries the role.
    yield _chunk(completion_id, created, model,
                 delta={"role": "assistant"}, finish_reason=None)
    # Stream the content as a single content delta (voice replies are short).
    if text:
        yield _chunk(completion_id, created, model,
                     delta={"content": text}, finish_reason=None)
    # Final chunk: empty delta + finish_reason=stop, then the DONE sentinel.
    yield _chunk(completion_id, created, model, delta={}, finish_reason="stop")
    yield "data: [DONE]\n\n"
