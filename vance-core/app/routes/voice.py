"""Voice push-to-talk routes (capability T2c).

WebSocket /ws/voice
    Push-to-talk: client streams raw PCM frames while the button is held,
    then sends the end sentinel {"type":"end"} (JSON). The server accumulates
    the frames, transcribes via faster-whisper (STT), and sends back:
        {"type":"transcript","text":"..."}
    If STT is unavailable it sends:
        {"type":"error","reason":"stt_unavailable","detail":"..."}
    NEVER fabricates a transcript.

POST /api/v3/voice/tts
    Body: {"text":"..."}
    Returns WAV bytes (audio/wav) or JSON {"error":"tts_unavailable",...}.

GET /api/v3/voice/status
    Cheap dep probe -- never loads models.
    Returns {"stt_ready":bool,"tts_ready":bool}.

Auth:
    HTTP endpoints use require_principal (same as all /api/v3/* routes).
    WebSocket: Authorization header is not standard in browser WebSocket API,
    so /ws/voice accepts a ?token= query parameter and validates it via
    resolve_principal. This matches the pattern used elsewhere in Vance
    (dev-token sentinel in dev mode; Supabase JWT in production).
    If the token is absent or invalid the WS closes with code 4401.
"""

from __future__ import annotations

import json
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from app.auth import Principal, require_principal, resolve_principal
from app.services.voice_stt_tts import VoiceUnavailable, status as stt_tts_status
from app.services.voice_stt_tts import synthesize, transcribe

log = logging.getLogger("vance-core.voice")

router = APIRouter()


# ---------------------------------------------------------------------------
# GET /api/v3/voice/status
# ---------------------------------------------------------------------------

@router.get("/api/v3/voice/status")
async def voice_status(_p: Principal = Depends(require_principal)) -> dict:
    """Dep probe -- cheap, never loads models.

    Returns the existing {stt_ready, tts_ready} booleans PLUS the active voice
    provider info: `provider` ('local'|'voicebox'), a `voicebox` block
    ({active, url, reachable, setup_hint}) and convenience flags
    (`voicebox_url`, `voicebox_reachable`, `setup_hint`). The voicebox
    reachability probe only runs when voicebox is the active provider, so the
    default 'local' path makes no network call.
    """
    return stt_tts_status()


# ---------------------------------------------------------------------------
# POST /api/v3/voice/tts
# ---------------------------------------------------------------------------

@router.post("/api/v3/voice/tts")
async def voice_tts(
    body: dict,
    _p: Principal = Depends(require_principal),
) -> Response:
    """Synthesize text to WAV. Returns audio/wav on success, JSON error otherwise."""
    text = str((body or {}).get("text", "")).strip()
    if not text:
        return JSONResponse({"error": "no_text", "detail": "text field required"}, status_code=400)
    try:
        from fastapi.concurrency import run_in_threadpool
        wav_bytes = await run_in_threadpool(synthesize, text)
    except VoiceUnavailable as exc:
        return JSONResponse(
            {"error": exc.reason, "detail": exc.detail},
            status_code=503,
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("tts synthesis error")
        return JSONResponse(
            {"error": "tts_unavailable", "detail": str(exc)},
            status_code=503,
        )
    return Response(content=wav_bytes, media_type="audio/wav")


# ---------------------------------------------------------------------------
# WebSocket /ws/voice  (push-to-talk STT)
# ---------------------------------------------------------------------------

# Sentinel the client sends as JSON to signal end of audio stream.
_END_SENTINEL_TYPE = "end"

# Maximum PCM bytes we buffer per utterance (~30 s at 16 kHz 16-bit mono).
_MAX_PCM_BYTES = 16_000 * 2 * 30  # 960 000 bytes


@router.websocket("/ws/voice")
async def voice_ws(
    websocket: WebSocket,
    token: Annotated[str | None, Query()] = None,
) -> None:
    """Push-to-talk WebSocket.

    Auth: the caller passes ?token=<bearer-value>. In dev mode "dev-token"
    is accepted. In production a valid Supabase JWT is required. Missing or
    invalid token closes with code 4401.

    Protocol:
        Client -> server: binary frames (raw PCM, 16-bit LE, 16 kHz mono)
                          while the push-to-talk button is held.
        Client -> server: JSON text frame {"type":"end"} to signal PTT release.
        Server -> client: JSON {"type":"transcript","text":"..."} or
                          JSON {"type":"error","reason":"...","detail":"..."}.
        Server -> client: JSON {"type":"silence"} if the audio produced no text.
    """
    # Authenticate before accepting the connection.
    principal = resolve_principal(f"Bearer {token}" if token else None)
    if principal is None:
        await websocket.close(code=4401)
        return

    await websocket.accept()
    pcm_chunks: list[bytes] = []

    try:
        while True:
            # receive_bytes() or receive_text() -- FastAPI/Starlette delivers
            # the right variant based on the frame type.
            try:
                data = await websocket.receive()
            except WebSocketDisconnect:
                break

            # Binary frame: PCM audio chunk
            if data.get("bytes") is not None:
                chunk = data["bytes"]
                if sum(len(c) for c in pcm_chunks) + len(chunk) > _MAX_PCM_BYTES:
                    await websocket.send_text(json.dumps({
                        "type": "error",
                        "reason": "audio_too_long",
                        "detail": "Push-to-talk limited to 30 seconds.",
                    }))
                    pcm_chunks = []
                    continue
                pcm_chunks.append(chunk)
                continue

            # Text frame: expect {"type":"end"} or other control messages
            if data.get("text") is not None:
                try:
                    msg = json.loads(data["text"])
                except Exception:
                    msg = {}

                if msg.get("type") == _END_SENTINEL_TYPE:
                    # End of push-to-talk: transcribe accumulated PCM.
                    audio = b"".join(pcm_chunks)
                    pcm_chunks = []
                    if not audio:
                        await websocket.send_text(json.dumps({
                            "type": "silence",
                        }))
                        continue

                    from fastapi.concurrency import run_in_threadpool
                    try:
                        text = await run_in_threadpool(transcribe, audio)
                    except VoiceUnavailable as exc:
                        await websocket.send_text(json.dumps({
                            "type": "error",
                            "reason": exc.reason,
                            "detail": exc.detail,
                        }))
                        continue
                    except Exception as exc:  # noqa: BLE001
                        log.exception("STT transcription error")
                        await websocket.send_text(json.dumps({
                            "type": "error",
                            "reason": "stt_unavailable",
                            "detail": str(exc),
                        }))
                        continue

                    if not text:
                        await websocket.send_text(json.dumps({"type": "silence"}))
                    else:
                        await websocket.send_text(json.dumps({
                            "type": "transcript",
                            "text": text,
                        }))
                # Ignore unknown control messages silently.
                continue

    except Exception:  # noqa: BLE001
        log.exception("voice websocket error")
    finally:
        try:
            await websocket.close()
        except Exception:  # noqa: BLE001
            pass
