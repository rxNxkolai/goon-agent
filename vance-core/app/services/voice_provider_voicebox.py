"""Voicebox voice provider: OPTIONAL local STT/TTS via the user-installed
jamiepine/voicebox voice studio (voicebox.sh / Windows MSI / docker compose).

Vance does NOT bundle Voicebox. This module talks to a Voicebox instance that
the USER runs locally, over its REST API. When Voicebox is absent/unreachable
the calls raise VoiceUnavailable with an honest, spoken-friendly message; the
'local' provider (faster-whisper + kokoro-onnx) remains the default + fallback.

Honesty rules (same discipline as voice_stt_tts / ollama_provider):
  * Never fabricate a transcript or synthesized audio. A failed/absent Voicebox
    raises VoiceUnavailable, it never returns made-up bytes/text.
  * reachable() never probes unless provider=voicebox; it never throws.
  * status() is secret-free (the configured URL is a LOCAL address, not a
    secret, so it is surfaced to help the user fix setup).
  * Only network target is the configured local Voicebox URL.

Wired Voicebox REST routes (confirmed against the cloned source at
C:\\Users\\nikol\\projects\\_repo-intake\\voicebox):
  * GET  /health              -> reachability probe.
        backend/routes/health.py:56  (returns HealthResponse {status:"healthy"}).
  * POST /transcribe          -> STT. multipart/form-data.
        backend/routes/transcription.py:19, fields: file=<UploadFile>,
        language (optional), model (optional). Returns
        models.TranscriptionResponse {"text": "..."} (models.py:160-ish).
        NOTE: the field name is `file` (the README curl's `audio=@` is the
        local filename, not the form field).
  * POST /speak               -> TTS step 1. application/json.
        backend/routes/speak.py:27, body {text, profile?, personality?}.
        Returns models.GenerationResponse {id, audio_path, status, ...}
        (models.py:105), JSON, NOT raw audio. 404 when no voice profile is
        resolvable for the client (no default profile bound).
  * GET  /audio/{generation_id} -> TTS step 2. Serves the generated audio file
        (FileResponse). backend/routes/audio.py:47. We fetch this to get bytes.

Because TTS is a two-step flow that requires a resolvable voice profile on the
Voicebox side, the TTS path degrades HONESTLY (raises VoiceUnavailable with a
clear setup message) whenever Voicebox returns no usable generation id / audio
or reports no profile, rather than guessing or fabricating audio.
"""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request
import uuid
from typing import Any

# Imported lazily where used to avoid an import cycle at module import time.
# (voice_stt_tts imports nothing from here; here we import its exception only.)

_PROBE_TIMEOUT_S = 1.0   # cheap reachability GET
_RW_TIMEOUT_S = 60.0     # STT/TTS can take a few seconds on local models
_CLIENT_ID = "vance"     # X-Voicebox-Client-Id, used for per-client voice binding

# Lazy probe cache: {"url": str, "reachable": bool}. Reset via _reset_probe_cache.
_probe_cache: dict[str, Any] | None = None


def _voice_unavailable():
    """Late import of the canonical exception so there is one shared type."""
    from app.services.voice_stt_tts import VoiceUnavailable
    return VoiceUnavailable


def enabled() -> bool:
    """True only when the active voice provider is 'voicebox'."""
    from app.config import voice_provider
    return voice_provider() == "voicebox"


def url() -> str:
    from app.config import voicebox_url
    return voicebox_url()


def _reset_probe_cache() -> None:
    global _probe_cache
    _probe_cache = None


def reachable(*, force: bool = False) -> bool:
    """Lazy + cached reachability probe (cheap GET /health). NEVER probes (no
    network) unless the provider is voicebox. Never throws: any failure means False.

    Mirrors ollama_provider.reachable so the readiness/status surfaces behave
    consistently across optional local providers.
    """
    global _probe_cache
    if not enabled():
        return False
    u = url()
    if (not force) and _probe_cache is not None and _probe_cache.get("url") == u:
        return bool(_probe_cache.get("reachable"))
    ok = False
    try:
        req = urllib.request.Request(u + "/health", method="GET",
                                     headers={"X-Voicebox-Client-Id": _CLIENT_ID})
        with urllib.request.urlopen(req, timeout=_PROBE_TIMEOUT_S) as resp:  # noqa: S310 local
            ok = 200 <= getattr(resp, "status", 200) < 500
    except Exception:  # noqa: BLE001 unreachable is a normal, honest outcome
        ok = False
    _probe_cache = {"url": u, "reachable": ok}
    return ok


def _setup_hint() -> str:
    """Short, human, spoken-friendly setup hint (no secrets, no URL guessing)."""
    return ("Install and run Voicebox from voicebox.sh, then it will connect "
            "automatically.")


# ── STT: POST /transcribe (multipart) ─────────────────────────────────────────

def _multipart(field_name: str, filename: str, content: bytes,
               extra_fields: dict[str, str]) -> tuple[bytes, str]:
    """Build a minimal multipart/form-data body (stdlib only, no requests dep).
    Returns (body_bytes, content_type)."""
    boundary = f"----vance{uuid.uuid4().hex}"
    crlf = b"\r\n"
    parts: list[bytes] = []
    for key, val in extra_fields.items():
        if val is None:
            continue
        parts.append(b"--" + boundary.encode())
        parts.append(f'Content-Disposition: form-data; name="{key}"'.encode())
        parts.append(b"")
        parts.append(str(val).encode())
    parts.append(b"--" + boundary.encode())
    parts.append(
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"'
        .encode())
    parts.append(b"Content-Type: audio/wav")
    parts.append(b"")
    body = crlf.join(parts) + crlf + content + crlf + b"--" + boundary.encode() + b"--" + crlf
    return body, f"multipart/form-data; boundary={boundary}"


def transcribe(audio_bytes: bytes) -> str:
    """POST audio to Voicebox /transcribe and return the transcript text.

    Raises VoiceUnavailable when Voicebox is unreachable or the request fails.
    NEVER fabricates a transcript. An empty transcript is returned verbatim
    (the caller treats empty as silence, same as the local provider).
    """
    VoiceUnavailable = _voice_unavailable()
    if not reachable():
        raise VoiceUnavailable("stt_unavailable",
                               f"Voicebox is not running. {_setup_hint()}")
    # Voicebox /transcribe wants a WAV-ish file. The /ws/voice frames are raw
    # 16-bit LE PCM mono @ 16 kHz; wrap raw PCM in a WAV header so Voicebox can
    # decode it. WAV input (RIFF) is passed through untouched.
    payload = audio_bytes if audio_bytes[:4] == b"RIFF" else _wrap_pcm_wav(audio_bytes)
    body, content_type = _multipart("file", "audio.wav", payload,
                                    {"model": "whisper-turbo"})
    try:
        req = urllib.request.Request(
            url() + "/transcribe", data=body, method="POST",
            headers={"Content-Type": content_type,
                     "X-Voicebox-Client-Id": _CLIENT_ID})
        with urllib.request.urlopen(req, timeout=_RW_TIMEOUT_S) as resp:  # noqa: S310 local
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:  # noqa: PERF203
        raise VoiceUnavailable(
            "stt_unavailable",
            f"Voicebox /transcribe returned HTTP {exc.code}.") from exc
    except Exception as exc:  # noqa: BLE001
        _reset_probe_cache()
        raise VoiceUnavailable(
            "stt_unavailable",
            f"Voicebox transcription failed: {type(exc).__name__}.") from exc
    text = (data.get("text") if isinstance(data, dict) else None) or ""
    return str(text).strip()


def _wrap_pcm_wav(pcm: bytes, sample_rate: int = 16000, channels: int = 1,
                  bits: int = 16) -> bytes:
    """Wrap raw 16-bit LE PCM mono @ 16 kHz in a minimal RIFF/WAV header so
    Voicebox's decoder accepts the /ws/voice frame format."""
    data_size = len(pcm)
    byte_rate = sample_rate * channels * (bits // 8)
    block_align = channels * (bits // 8)
    header = (
        b"RIFF" + (data_size + 36).to_bytes(4, "little") + b"WAVEfmt "
        + (16).to_bytes(4, "little") + (1).to_bytes(2, "little")
        + channels.to_bytes(2, "little") + sample_rate.to_bytes(4, "little")
        + byte_rate.to_bytes(4, "little") + block_align.to_bytes(2, "little")
        + bits.to_bytes(2, "little") + b"data" + data_size.to_bytes(4, "little")
    )
    return header + pcm


# ── TTS: POST /speak (JSON) then GET /audio/{id} (bytes) ──────────────────────

def synthesize(text: str) -> bytes:
    """Two-step Voicebox TTS: POST /speak to create a generation, then GET
    /audio/{id} to fetch the audio bytes.

    Raises VoiceUnavailable (honest degrade) when Voicebox is unreachable, when
    no voice profile is resolvable (404 from /speak), or when no usable
    generation id / audio comes back. NEVER fabricates audio. The input text is
    NEVER echoed to logs.
    """
    VoiceUnavailable = _voice_unavailable()
    if not reachable():
        raise VoiceUnavailable("tts_unavailable",
                               f"Voicebox is not running. {_setup_hint()}")

    # Step 1: create a generation via /speak (resolves the per-client voice).
    try:
        body = json.dumps({"text": text}).encode("utf-8")
        req = urllib.request.Request(
            url() + "/speak", data=body, method="POST",
            headers={"Content-Type": "application/json",
                     "X-Voicebox-Client-Id": _CLIENT_ID})
        with urllib.request.urlopen(req, timeout=_RW_TIMEOUT_S) as resp:  # noqa: S310 local
            gen = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            # No voice profile bound for this client: honest setup degrade.
            raise VoiceUnavailable(
                "tts_unavailable",
                "Voicebox has no voice profile set up yet. Open Voicebox, create "
                "or select a voice, then try again.") from exc
        raise VoiceUnavailable(
            "tts_unavailable",
            f"Voicebox /speak returned HTTP {exc.code}.") from exc
    except Exception as exc:  # noqa: BLE001
        _reset_probe_cache()
        raise VoiceUnavailable(
            "tts_unavailable",
            f"Voicebox synthesis failed: {type(exc).__name__}.") from exc

    gen_id = gen.get("id") if isinstance(gen, dict) else None
    if not gen_id:
        # Confirmed-shape says /speak returns {id, audio_path, ...}; without an
        # id we cannot fetch audio. Degrade honestly rather than fabricate.
        raise VoiceUnavailable(
            "tts_unavailable",
            "Voicebox did not return a usable audio reference.")

    # Step 2: fetch the generated audio bytes.
    try:
        req2 = urllib.request.Request(
            url() + f"/audio/{gen_id}", method="GET",
            headers={"X-Voicebox-Client-Id": _CLIENT_ID})
        with urllib.request.urlopen(req2, timeout=_RW_TIMEOUT_S) as resp:  # noqa: S310 local
            audio = resp.read()
    except Exception as exc:  # noqa: BLE001
        raise VoiceUnavailable(
            "tts_unavailable",
            f"Voicebox audio fetch failed: {type(exc).__name__}.") from exc
    if not audio:
        raise VoiceUnavailable("tts_unavailable",
                               "Voicebox returned empty audio.")
    return audio


# ── Diagnostics ───────────────────────────────────────────────────────────────

def status() -> dict[str, Any]:
    """Secret-free diagnostics for the voicebox provider. The configured URL is
    a LOCAL address (not a secret) and is surfaced to help the user fix setup.
    `reachable` is probed only when provider=voicebox."""
    active = enabled()
    rch = reachable() if active else False
    return {
        "provider": "voicebox",
        "active": active,                 # VANCE_VOICE_PROVIDER == voicebox
        "url": url(),                     # local address, safe to show
        "reachable": rch,
        "setup_hint": "" if rch else _setup_hint(),
    }


# Buffer-friendly export so callers can wrap streams symmetrically with the
# local provider (which also accepts raw bytes / BytesIO via voice_stt_tts).
def _as_bytes(data: Any) -> bytes:
    if isinstance(data, (bytes, bytearray)):
        return bytes(data)
    if isinstance(data, io.BytesIO):
        return data.getvalue()
    return bytes(data)
