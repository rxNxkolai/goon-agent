"""Voice STT/TTS singletons for push-to-talk (capability T2c).

faster-whisper (MIT) for speech-to-text; kokoro-onnx (Apache 2.0 model,
MIT wrapper) for text-to-speech. Both are lazy-loaded on first use so a
missing dep or model never crashes import or tests.

Honesty rules (same discipline as desktop_operator):
  * If the dep is not installed, raise VoiceUnavailable with a machine-
    checkable reason tag (stt_unavailable | tts_unavailable). NEVER
    fabricate a transcript or synthesized audio.
  * status() probes dep presence only -- it never loads the models, so it
    is always cheap to call.
  * The mockable seams are _transcribe() and _synthesize(); tests patch
    those instead of the heavy singletons.
"""

from __future__ import annotations

import io
import threading
from typing import Any


class VoiceUnavailable(Exception):
    """Raised when STT or TTS cannot run.

    reason: "stt_unavailable" | "tts_unavailable"
    detail: human-readable explanation (dep missing, model absent, etc.)
    """

    def __init__(self, reason: str, detail: str = "") -> None:
        self.reason = reason
        self.detail = detail
        super().__init__(f"{reason}: {detail}" if detail else reason)


# ---------------------------------------------------------------------------
# Dependency probes (never load the model; just check importability)
# ---------------------------------------------------------------------------

def stt_deps_available() -> bool:
    """True when faster-whisper is importable."""
    try:
        import faster_whisper  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def tts_deps_available() -> bool:
    """True when kokoro-onnx is importable."""
    try:
        import kokoro_onnx  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def status() -> dict[str, Any]:
    """Cheap probe of the ACTIVE voice provider, no model load.

    Always reports the local dep booleans (stt_ready/tts_ready) so existing
    callers keep working. When a provider is selected it adds a `provider`
    block: active provider, voicebox configured URL, voicebox reachability, and
    a human setup hint when voicebox is not reachable. The reachability probe is
    a cheap local GET that only runs when provider=voicebox (never by default).
    """
    from app.config import voice_provider

    active = voice_provider()
    out: dict[str, Any] = {
        # Local dep presence: unchanged contract, never loads a model.
        "stt_ready": stt_deps_available(),
        "tts_ready": tts_deps_available(),
        "provider": active,
    }
    # Voicebox sub-status (probed only when it is the active provider).
    try:
        from app.services import voice_provider_voicebox as _vb

        vb = _vb.status()
    except Exception as exc:  # noqa: BLE001 status() must never raise
        vb = {"provider": "voicebox", "active": active == "voicebox",
              "url": "", "reachable": False,
              "setup_hint": f"voicebox status error: {type(exc).__name__}"}
    out["voicebox"] = vb
    # Convenience flags so the route/readiness layers don't re-derive them.
    out["voicebox_url"] = vb.get("url", "")
    out["voicebox_reachable"] = bool(vb.get("reachable"))
    out["setup_hint"] = vb.get("setup_hint", "") if active == "voicebox" else ""
    return out


# ---------------------------------------------------------------------------
# STT singleton (faster-whisper)
# ---------------------------------------------------------------------------

_STT_LOCK = threading.Lock()
_STT_MODEL: Any = None  # WhisperModel, loaded once

_STT_MODEL_SIZE = "distil-small.en"  # ~150 MB; swap to "small" for multilingual


def _load_stt() -> Any:
    global _STT_MODEL
    with _STT_LOCK:
        if _STT_MODEL is not None:
            return _STT_MODEL
        try:
            from faster_whisper import WhisperModel  # type: ignore
        except Exception as exc:
            raise VoiceUnavailable(
                "stt_unavailable",
                f"faster-whisper not installed: {exc}",
            ) from exc
        try:
            # cpu + int8 = works without CUDA; float16 for GPU if available.
            _STT_MODEL = WhisperModel(_STT_MODEL_SIZE, device="cpu", compute_type="int8")
        except Exception as exc:
            raise VoiceUnavailable(
                "stt_unavailable",
                f"faster-whisper model load failed (model='{_STT_MODEL_SIZE}'): {exc}",
            ) from exc
        return _STT_MODEL


def _transcribe(audio_bytes: bytes) -> str:
    """Mockable STT seam. Accepts raw PCM (16-bit LE, 16 kHz mono) or WAV bytes.
    Returns the transcript string. Raises VoiceUnavailable on any failure.
    NEVER returns an empty string as success -- an empty result means nothing
    was heard, and the caller should treat it as silence."""
    model = _load_stt()
    # faster-whisper needs a file-like; wrap bytes in a BytesIO so no temp file.
    try:
        import numpy as _np
        if audio_bytes[:4] == b"RIFF":
            # WAV container: faster-whisper (PyAV) decodes it directly.
            source: Any = io.BytesIO(audio_bytes)
        else:
            # Raw 16-bit LE PCM mono at 16 kHz (the /ws/voice frame format).
            source = _np.frombuffer(audio_bytes, dtype=_np.int16).astype(_np.float32) / 32768.0
        segments, _info = model.transcribe(source, language="en", beam_size=1)
        text = " ".join(seg.text.strip() for seg in segments).strip()
        return text
    except Exception as exc:
        raise VoiceUnavailable("stt_unavailable", f"transcription failed: {exc}") from exc


def transcribe(audio_bytes: bytes) -> str:
    """Public STT entry-point. Routes to the ACTIVE provider:

      * 'local' (DEFAULT) → _transcribe (faster-whisper). Tests patch
        _transcribe, so local behavior is byte-identical to before.
      * 'voicebox' → POST the audio to the user-installed Voicebox /transcribe.
        When Voicebox is unreachable it raises VoiceUnavailable with an honest
        setup message; it NEVER silently falls back and NEVER fabricates text.

    The local provider remains the documented fallback: a user can switch back
    to 'local' at any time.
    """
    from app.config import voice_provider

    if voice_provider() == "voicebox":
        from app.services import voice_provider_voicebox
        return voice_provider_voicebox.transcribe(audio_bytes)
    return _transcribe(audio_bytes)


# ---------------------------------------------------------------------------
# TTS singleton (kokoro-onnx)
# ---------------------------------------------------------------------------

_TTS_LOCK = threading.Lock()
_TTS_MODEL: Any = None  # Kokoro model, loaded once

_TTS_VOICE = "af"  # default voice (present in the v0.19 voices.bin), American female
_TTS_SAMPLE_RATE = 24000   # kokoro default output sample rate


def _load_tts() -> Any:
    global _TTS_MODEL
    with _TTS_LOCK:
        if _TTS_MODEL is not None:
            return _TTS_MODEL
        try:
            from kokoro_onnx import Kokoro  # type: ignore
        except Exception as exc:
            raise VoiceUnavailable(
                "tts_unavailable",
                f"kokoro-onnx not installed: {exc}",
            ) from exc
        try:
            import os as _os
            _vmd = _os.environ.get("VANCE_VOICE_MODEL_DIR") or _os.path.join(_os.path.dirname(__file__), "..", "storage", "voice_models")
            _vmd = _os.path.abspath(_vmd)
            _TTS_MODEL = Kokoro(_os.path.join(_vmd, "kokoro-v0_19.onnx"), _os.path.join(_vmd, "voices.bin"))
        except Exception as exc:
            raise VoiceUnavailable(
                "tts_unavailable",
                f"kokoro-onnx model load failed: {exc}",
            ) from exc
        return _TTS_MODEL


def _wav_header(num_samples: int, sample_rate: int, num_channels: int = 1,
                bits_per_sample: int = 16) -> bytes:
    """Minimal RIFF/WAV header for PCM data."""
    data_size = num_samples * num_channels * (bits_per_sample // 8)
    header_size = 44
    return (
        b"RIFF"
        + (data_size + header_size - 8).to_bytes(4, "little")
        + b"WAVEfmt "
        + (16).to_bytes(4, "little")       # chunk size
        + (1).to_bytes(2, "little")         # PCM format
        + num_channels.to_bytes(2, "little")
        + sample_rate.to_bytes(4, "little")
        + (sample_rate * num_channels * bits_per_sample // 8).to_bytes(4, "little")
        + (num_channels * bits_per_sample // 8).to_bytes(2, "little")
        + bits_per_sample.to_bytes(2, "little")
        + b"data"
        + data_size.to_bytes(4, "little")
    )


def _synthesize(text: str) -> bytes:
    """Mockable TTS seam. Accepts plain text, returns WAV bytes (RIFF/PCM 16-bit
    LE, 24 kHz mono). Raises VoiceUnavailable when TTS is not available or fails.
    The input text is NEVER echoed to logs."""
    kokoro = _load_tts()
    try:
        # kokoro_onnx.Kokoro.create() returns (samples_float32, sample_rate)
        samples, sr = kokoro.create(text, voice=_TTS_VOICE, speed=1.0, lang="en-us")
    except Exception as exc:
        raise VoiceUnavailable("tts_unavailable", f"synthesis failed: {exc}") from exc

    # Convert float32 [-1, 1] to int16 PCM
    import array
    import struct

    sr = sr or _TTS_SAMPLE_RATE
    pcm_samples = [max(-32768, min(32767, int(s * 32767))) for s in samples]
    pcm_bytes = struct.pack(f"<{len(pcm_samples)}h", *pcm_samples)
    header = _wav_header(len(pcm_samples), sr)
    return header + pcm_bytes


def synthesize(text: str) -> bytes:
    """Public TTS entry-point. Routes to the ACTIVE provider:

      * 'local' (DEFAULT) → _synthesize (kokoro-onnx). Tests patch _synthesize,
        so local behavior is byte-identical to before.
      * 'voicebox' → POST text to the user-installed Voicebox /speak then fetch
        /audio/{id}. When Voicebox is unreachable (or has no voice profile set
        up) it raises VoiceUnavailable with an honest setup message; it NEVER
        silently falls back and NEVER fabricates audio.

    The local provider remains the documented fallback.
    """
    from app.config import voice_provider

    if voice_provider() == "voicebox":
        from app.services import voice_provider_voicebox
        return voice_provider_voicebox.synthesize(text)
    return _synthesize(text)
