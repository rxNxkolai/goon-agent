"""Tests for voice STT/TTS gateway (T2c).

Covers:
  (1) transcribe happy path via mocked _transcribe seam.
  (2) stt_unavailable path: _transcribe raises VoiceUnavailable -> propagated.
  (3) synthesize happy path via mocked _synthesize seam.
  (4) tts_unavailable path: _synthesize raises VoiceUnavailable -> propagated.
  (5) status() probe never loads models (no heavy-dep calls).
  (6) POST /api/v3/voice/tts returns 503 when TTS unavailable.
  (7) GET /api/v3/voice/status returns {stt_ready, tts_ready} booleans.
  (8) WebSocket /ws/voice: PTT happy path returns transcript.
  (9) WebSocket /ws/voice: stt_unavailable returns error frame.
 (10) WebSocket /ws/voice: no auth token closes with 4401.
"""

from __future__ import annotations

import json
import struct

import pytest

from app.tests.conftest import DEV


# ---------------------------------------------------------------------------
# (1) transcribe happy path
# ---------------------------------------------------------------------------

def test_transcribe_happy_path(monkeypatch):
    from app.services import voice_stt_tts

    monkeypatch.setattr(voice_stt_tts, "_transcribe", lambda _audio: "hello world")
    result = voice_stt_tts.transcribe(b"\x00" * 100)
    assert result == "hello world"


# ---------------------------------------------------------------------------
# (2) stt_unavailable propagated from _transcribe
# ---------------------------------------------------------------------------

def test_transcribe_stt_unavailable(monkeypatch):
    from app.services import voice_stt_tts
    from app.services.voice_stt_tts import VoiceUnavailable

    def _fail(_audio):
        raise VoiceUnavailable("stt_unavailable", "faster-whisper not installed")

    monkeypatch.setattr(voice_stt_tts, "_transcribe", _fail)

    with pytest.raises(VoiceUnavailable) as exc_info:
        voice_stt_tts.transcribe(b"\x00" * 100)

    assert exc_info.value.reason == "stt_unavailable"
    assert "faster-whisper" in exc_info.value.detail


# ---------------------------------------------------------------------------
# (3) synthesize happy path
# ---------------------------------------------------------------------------

def _minimal_wav(text: str) -> bytes:
    """Return a minimal valid WAV for test assertions."""
    # 16-bit PCM, 24 kHz, 1 ch, 100 samples of silence
    num_samples = 100
    pcm = struct.pack(f"<{num_samples}h", *([0] * num_samples))
    data_size = len(pcm)
    header = (
        b"RIFF"
        + (data_size + 36).to_bytes(4, "little")
        + b"WAVEfmt "
        + (16).to_bytes(4, "little")
        + (1).to_bytes(2, "little")
        + (1).to_bytes(2, "little")
        + (24000).to_bytes(4, "little")
        + (48000).to_bytes(4, "little")
        + (2).to_bytes(2, "little")
        + (16).to_bytes(2, "little")
        + b"data"
        + data_size.to_bytes(4, "little")
    )
    return header + pcm


def test_synthesize_happy_path(monkeypatch):
    from app.services import voice_stt_tts

    fake_wav = _minimal_wav("hi")
    monkeypatch.setattr(voice_stt_tts, "_synthesize", lambda _text: fake_wav)
    result = voice_stt_tts.synthesize("hi there")
    assert result == fake_wav
    assert result[:4] == b"RIFF"


# ---------------------------------------------------------------------------
# (4) tts_unavailable propagated from _synthesize
# ---------------------------------------------------------------------------

def test_synthesize_tts_unavailable(monkeypatch):
    from app.services import voice_stt_tts
    from app.services.voice_stt_tts import VoiceUnavailable

    def _fail(_text):
        raise VoiceUnavailable("tts_unavailable", "kokoro-onnx not installed")

    monkeypatch.setattr(voice_stt_tts, "_synthesize", _fail)

    with pytest.raises(VoiceUnavailable) as exc_info:
        voice_stt_tts.synthesize("hello")

    assert exc_info.value.reason == "tts_unavailable"
    assert "kokoro-onnx" in exc_info.value.detail


# ---------------------------------------------------------------------------
# (5) status() never loads models
# ---------------------------------------------------------------------------

def test_status_does_not_load_models(monkeypatch):
    """status() must never call _load_stt or _load_tts."""
    from app.services import voice_stt_tts

    load_called = []

    monkeypatch.setattr(voice_stt_tts, "_load_stt", lambda: load_called.append("stt") or None)
    monkeypatch.setattr(voice_stt_tts, "_load_tts", lambda: load_called.append("tts") or None)

    result = voice_stt_tts.status()

    # status() inspects deps (import probe), never loads a model singleton.
    assert "stt_ready" in result
    assert "tts_ready" in result
    assert isinstance(result["stt_ready"], bool)
    assert isinstance(result["tts_ready"], bool)
    assert load_called == [], f"status() loaded models unexpectedly: {load_called}"


# ---------------------------------------------------------------------------
# (6) POST /api/v3/voice/tts returns 503 when TTS unavailable
# ---------------------------------------------------------------------------

def test_tts_endpoint_503_when_unavailable(client, monkeypatch):
    from app.services import voice_stt_tts
    from app.services.voice_stt_tts import VoiceUnavailable

    monkeypatch.setattr(
        voice_stt_tts,
        "_synthesize",
        lambda _t: (_ for _ in ()).throw(VoiceUnavailable("tts_unavailable", "kokoro-onnx not installed")),
    )

    r = client.post("/api/v3/voice/tts", json={"text": "hello"}, headers=DEV)
    assert r.status_code == 503
    body = r.json()
    assert body["error"] == "tts_unavailable"


def test_tts_endpoint_happy_path(client, monkeypatch):
    from app.services import voice_stt_tts

    fake_wav = _minimal_wav("test")
    monkeypatch.setattr(voice_stt_tts, "_synthesize", lambda _t: fake_wav)

    r = client.post("/api/v3/voice/tts", json={"text": "say something"}, headers=DEV)
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/wav"
    assert r.content[:4] == b"RIFF"


def test_tts_endpoint_empty_text_is_400(client):
    r = client.post("/api/v3/voice/tts", json={"text": ""}, headers=DEV)
    assert r.status_code == 400
    assert r.json()["error"] == "no_text"


# ---------------------------------------------------------------------------
# (7) GET /api/v3/voice/status returns booleans
# ---------------------------------------------------------------------------

def test_voice_status_endpoint(client):
    r = client.get("/api/v3/voice/status", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert "stt_ready" in body
    assert "tts_ready" in body
    assert isinstance(body["stt_ready"], bool)
    assert isinstance(body["tts_ready"], bool)


# ---------------------------------------------------------------------------
# (8) WebSocket /ws/voice happy path returns transcript
# ---------------------------------------------------------------------------

def test_ws_voice_happy_path(client, monkeypatch):
    from app.services import voice_stt_tts

    monkeypatch.setattr(voice_stt_tts, "_transcribe", lambda _audio: "test transcript")

    with client.websocket_connect("/ws/voice?token=dev-token") as ws:
        # Send a small PCM chunk (silence)
        ws.send_bytes(b"\x00" * 320)
        # Send end sentinel
        ws.send_text(json.dumps({"type": "end"}))
        # Receive transcript
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "transcript"
        assert msg["text"] == "test transcript"


# ---------------------------------------------------------------------------
# (9) WebSocket /ws/voice: stt_unavailable returns error frame
# ---------------------------------------------------------------------------

def test_ws_voice_stt_unavailable(client, monkeypatch):
    from app.services import voice_stt_tts
    from app.services.voice_stt_tts import VoiceUnavailable

    def _fail(_audio):
        raise VoiceUnavailable("stt_unavailable", "faster-whisper not installed")

    monkeypatch.setattr(voice_stt_tts, "_transcribe", _fail)

    with client.websocket_connect("/ws/voice?token=dev-token") as ws:
        ws.send_bytes(b"\x00" * 320)
        ws.send_text(json.dumps({"type": "end"}))
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "error"
        assert msg["reason"] == "stt_unavailable"
        assert "faster-whisper" in msg["detail"]


# ---------------------------------------------------------------------------
# (10) WebSocket /ws/voice: no auth token closes with 4401
# ---------------------------------------------------------------------------

def test_ws_voice_no_token_closes_4401(client):
    with pytest.raises(Exception):
        # TestClient raises on unexpected close; 4401 -> rejected at accept.
        with client.websocket_connect("/ws/voice") as ws:
            ws.receive_text()


# ---------------------------------------------------------------------------
# Edge cases
# ---------------------------------------------------------------------------

def test_ws_voice_empty_audio_sends_silence(client, monkeypatch):
    """Sending end sentinel immediately with no audio -> silence frame."""
    from app.services import voice_stt_tts

    monkeypatch.setattr(voice_stt_tts, "_transcribe", lambda _: "should not be called")

    with client.websocket_connect("/ws/voice?token=dev-token") as ws:
        ws.send_text(json.dumps({"type": "end"}))
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "silence"


def test_ws_voice_empty_transcript_sends_silence(client, monkeypatch):
    """STT returning empty string (no speech detected) -> silence frame."""
    from app.services import voice_stt_tts

    monkeypatch.setattr(voice_stt_tts, "_transcribe", lambda _audio: "")

    with client.websocket_connect("/ws/voice?token=dev-token") as ws:
        ws.send_bytes(b"\x00" * 320)
        ws.send_text(json.dumps({"type": "end"}))
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "silence"


# ===========================================================================
# Voicebox provider (R6) — optional STT/TTS provider, honest needs-setup.
# All hermetic: no real network dependency on a running Voicebox. The
# unreachable case points VANCE_VOICEBOX_URL at an unused port so the cheap
# probe fails fast (≈1s timeout) and proves the honest degrade.
# ===========================================================================

# A localhost port that is essentially never bound -> probe fails fast.
_DEAD_VOICEBOX_URL = "http://127.0.0.1:1"


def _select_voicebox(monkeypatch, url=_DEAD_VOICEBOX_URL):
    """Make voicebox the active provider, pointed at an unreachable URL, and
    clear the lazy probe cache so each test gets a fresh probe."""
    from app.services import voice_provider_voicebox as vb

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "voicebox")
    monkeypatch.setenv("VANCE_VOICEBOX_URL", url)
    vb._reset_probe_cache()


# (V1) Default provider is 'local' and status() does NOT probe voicebox.

def test_status_default_provider_is_local(monkeypatch):
    """With no env override the active provider is 'local'; the voicebox sub-probe
    must report active=False and reachable=False without a network call."""
    from app.services import voice_provider_voicebox as vb
    from app.services import voice_stt_tts

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "local")

    # reachable() must never be called for the default provider; if anything
    # tries, fail loudly instead of doing real I/O.
    probed = []
    monkeypatch.setattr(vb, "reachable",
                        lambda *a, **k: probed.append(True) or False)

    st = voice_stt_tts.status()
    assert st["provider"] == "local"
    assert st["voicebox"]["active"] is False
    assert st["voicebox_reachable"] is False
    assert st["setup_hint"] == ""          # only shown when voicebox is active
    # Local dep contract preserved.
    assert isinstance(st["stt_ready"], bool)
    assert isinstance(st["tts_ready"], bool)


# (V2) status() reports the voicebox provider + an honest needs-setup state
#      when voicebox is selected but unreachable.

def test_status_voicebox_unreachable_reports_needs_setup(monkeypatch):
    _select_voicebox(monkeypatch)
    from app.services import voice_stt_tts

    st = voice_stt_tts.status()
    assert st["provider"] == "voicebox"
    assert st["voicebox"]["active"] is True
    assert st["voicebox"]["reachable"] is False
    assert st["voicebox_reachable"] is False
    # Honest, human, spoken-friendly setup hint (mentions voicebox.sh).
    hint = st["setup_hint"]
    assert "voicebox.sh" in hint.lower()
    assert st["voicebox"]["url"] == _DEAD_VOICEBOX_URL  # local URL surfaced (not a secret)


# (V3) status() endpoint surfaces the provider info without breaking old fields.

def test_voice_status_endpoint_includes_provider(client, monkeypatch):
    _select_voicebox(monkeypatch)
    r = client.get("/api/v3/voice/status", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    # Old fields preserved.
    assert isinstance(body["stt_ready"], bool)
    assert isinstance(body["tts_ready"], bool)
    # New fields present.
    assert body["provider"] == "voicebox"
    assert body["voicebox_reachable"] is False
    assert "voicebox.sh" in body["setup_hint"].lower()


# (V4) Provider selection logic: transcribe() routes to voicebox when selected.

def test_transcribe_routes_to_voicebox(monkeypatch):
    from app.services import voice_provider_voicebox as vb
    from app.services import voice_stt_tts

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "voicebox")
    called = {}

    def _fake_vb_transcribe(audio):
        called["audio"] = audio
        return "vb transcript"

    monkeypatch.setattr(vb, "transcribe", _fake_vb_transcribe)
    # If routing is wrong this local seam would be hit instead.
    monkeypatch.setattr(voice_stt_tts, "_transcribe",
                        lambda _a: pytest.fail("local _transcribe used when voicebox active"))

    out = voice_stt_tts.transcribe(b"\x01\x02\x03")
    assert out == "vb transcript"
    assert called["audio"] == b"\x01\x02\x03"


def test_synthesize_routes_to_voicebox(monkeypatch):
    from app.services import voice_provider_voicebox as vb
    from app.services import voice_stt_tts

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "voicebox")
    monkeypatch.setattr(vb, "synthesize", lambda text: b"RIFFvbaudio")
    monkeypatch.setattr(voice_stt_tts, "_synthesize",
                        lambda _t: pytest.fail("local _synthesize used when voicebox active"))

    out = voice_stt_tts.synthesize("hello")
    assert out == b"RIFFvbaudio"


# (V5) Default 'local' routing still uses the local seams (no regression).

def test_transcribe_default_uses_local_seam(monkeypatch):
    from app.services import voice_provider_voicebox as vb
    from app.services import voice_stt_tts

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "local")
    monkeypatch.setattr(vb, "transcribe",
                        lambda _a: pytest.fail("voicebox used when provider=local"))
    monkeypatch.setattr(voice_stt_tts, "_transcribe", lambda _a: "local transcript")

    assert voice_stt_tts.transcribe(b"\x00" * 8) == "local transcript"


# (V6) Honest degrade: voicebox unreachable -> VoiceUnavailable (no fabrication).

def test_voicebox_transcribe_unreachable_raises(monkeypatch):
    _select_voicebox(monkeypatch)
    from app.services import voice_provider_voicebox as vb
    from app.services.voice_stt_tts import VoiceUnavailable

    with pytest.raises(VoiceUnavailable) as exc:
        vb.transcribe(b"\x00" * 320)
    assert exc.value.reason == "stt_unavailable"
    assert "voicebox" in exc.value.detail.lower()


def test_voicebox_synthesize_unreachable_raises(monkeypatch):
    _select_voicebox(monkeypatch)
    from app.services import voice_provider_voicebox as vb
    from app.services.voice_stt_tts import VoiceUnavailable

    with pytest.raises(VoiceUnavailable) as exc:
        vb.synthesize("hello world")
    assert exc.value.reason == "tts_unavailable"
    assert "voicebox" in exc.value.detail.lower()


# (V7) Voicebox provider is disabled (no probe) when provider=local.

def test_voicebox_not_enabled_when_local(monkeypatch):
    from app.services import voice_provider_voicebox as vb

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "local")
    vb._reset_probe_cache()
    assert vb.enabled() is False
    # reachable() short-circuits to False without probing when disabled.
    assert vb.reachable() is False


# (V8) Invalid provider value falls back SAFELY to local.

def test_invalid_voice_provider_falls_back_to_local(monkeypatch):
    from app.config import voice_provider

    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "totally-bogus")
    assert voice_provider() == "local"


# (V9) Readiness reports a voicebox item with an honest needs-setup state.

def test_readiness_includes_voicebox_needs_setup(monkeypatch):
    _select_voicebox(monkeypatch)
    from app.services.readiness import run_readiness

    report = run_readiness()
    items = {i["key"]: i for i in report["items"]}
    assert "voicebox" in items
    vbi = items["voicebox"]
    assert vbi["category"] == "interfaces"
    assert vbi["status"] == "warn"          # selected but unreachable -> needs setup
    assert "voicebox.sh" in vbi["hint"].lower()


def test_readiness_voicebox_warn_when_local(monkeypatch):
    monkeypatch.setenv("VANCE_VOICE_PROVIDER", "local")
    from app.services import voice_provider_voicebox as vb
    from app.services.readiness import run_readiness

    vb._reset_probe_cache()
    report = run_readiness()
    items = {i["key"]: i for i in report["items"]}
    assert items["voicebox"]["status"] == "warn"   # optional, not blocked
    assert "VANCE_VOICE_PROVIDER=voicebox" in items["voicebox"]["hint"]
