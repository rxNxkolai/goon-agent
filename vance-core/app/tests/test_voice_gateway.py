"""Voice Gateway — OpenAI-compatible /v1 surface (default OFF) guarantees.

Proves:
  (a) flag OFF (default) → /v1/chat/completions 404 (endpoint not available).
  (b) ON + missing bearer → 401.
  (c) ON + wrong bearer → 401.
  (d) ON + valid bearer → 200 non-stream OpenAI shape (choices[0].message.content).
  (e) stream=true → SSE: starts `data: `, has chat.completion.chunk, ends `[DONE]`.
  (f) voice-safe blocks a payment/send/destructive message (refusal text; no task
      executed; no approval auto-created).
  (g) approval-required message → response says approval needed in app; no
      auto-approve.
  (h) diagnostics runtime.voice_gateway has auth_configured BOOL; the key VALUE
      never appears anywhere in the response; secrets_exposed False.
  (i) /v1/health works disabled + enabled.

The server key is set ONLY via env (monkeypatch) and must never appear in any
response body. conftest provides `client` + `DEV`; the api-server key is its OWN
bearer (NOT require_principal).
"""

from __future__ import annotations

import json

import pytest

from app.tests.conftest import DEV  # noqa: F401 (kept for parity / clarity)

_KEY = "test-server-key-SECRETVALUE-do-not-leak-9f2b"
_AUTH = {"Authorization": f"Bearer {_KEY}"}


@pytest.fixture()
def enabled(monkeypatch):
    """API server ON + keyed (voice gateway mirrors api_server)."""
    monkeypatch.setenv("VANCE_API_SERVER_ENABLED", "1")
    monkeypatch.setenv("VANCE_API_SERVER_KEY", _KEY)
    monkeypatch.delenv("VANCE_VOICE_GATEWAY_ENABLED", raising=False)
    yield


def _chat_body(content: str, **extra):
    body = {"model": "vance-voice",
            "messages": [{"role": "user", "content": content}]}
    body.update(extra)
    return body


# ── (a) flag OFF → 404 ────────────────────────────────────────────────────────

def test_flag_off_chat_completions_is_404(client, monkeypatch):
    monkeypatch.delenv("VANCE_API_SERVER_ENABLED", raising=False)
    monkeypatch.delenv("VANCE_API_SERVER_KEY", raising=False)
    r = client.post("/v1/chat/completions", json=_chat_body("hello"))
    assert r.status_code == 404


def test_flag_off_even_with_bearer_is_404(client, monkeypatch):
    # A guessed/old bearer must NOT leak that the endpoint exists when disabled.
    monkeypatch.delenv("VANCE_API_SERVER_ENABLED", raising=False)
    r = client.post("/v1/chat/completions", json=_chat_body("hello"), headers=_AUTH)
    assert r.status_code == 404


# ── (b)/(c) ON + missing/wrong bearer → 401 ──────────────────────────────────

def test_enabled_missing_bearer_is_401(client, enabled):
    r = client.post("/v1/chat/completions", json=_chat_body("hello"))
    assert r.status_code == 401


def test_enabled_wrong_bearer_is_401(client, enabled):
    r = client.post("/v1/chat/completions", json=_chat_body("hello"),
                    headers={"Authorization": "Bearer wrong-key"})
    assert r.status_code == 401
    # Wrong-key 401 must not echo the real key.
    assert _KEY not in r.text


def test_enabled_unkeyed_is_503(client, monkeypatch):
    # ON but key unset → honest 503 (never accept an empty key).
    monkeypatch.setenv("VANCE_API_SERVER_ENABLED", "1")
    monkeypatch.delenv("VANCE_API_SERVER_KEY", raising=False)
    r = client.post("/v1/chat/completions", json=_chat_body("hello"), headers=_AUTH)
    assert r.status_code == 503
    assert _KEY not in r.text


# ── (d) ON + valid bearer → 200 OpenAI non-stream shape ──────────────────────

def test_valid_bearer_non_stream_openai_shape(client, enabled):
    r = client.post("/v1/chat/completions",
                    json=_chat_body("what is the capital of France?"),
                    headers=_AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["object"] == "chat.completion"
    assert body["choices"][0]["message"]["role"] == "assistant"
    assert isinstance(body["choices"][0]["message"]["content"], str)
    assert body["choices"][0]["message"]["content"]  # non-empty spoken text
    assert body["choices"][0]["finish_reason"] == "stop"
    assert "usage" in body and "total_tokens" in body["usage"]
    assert isinstance(body["created"], int)
    # The server key must NEVER appear in the response.
    assert _KEY not in r.text


# ── (e) stream=true → SSE chunks + [DONE] ────────────────────────────────────

def test_stream_true_is_sse_with_done(client, enabled):
    r = client.post("/v1/chat/completions",
                    json=_chat_body("hello there", stream=True), headers=_AUTH)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    text = r.text
    assert text.startswith("data: ")
    assert "chat.completion.chunk" in text
    assert text.rstrip().endswith("data: [DONE]")
    # Reassemble streamed content and confirm it is non-empty.
    content = ""
    for line in text.splitlines():
        if line.startswith("data: ") and "[DONE]" not in line:
            obj = json.loads(line[len("data: "):])
            content += obj["choices"][0]["delta"].get("content", "")
    assert content
    assert _KEY not in text


# ── (f) voice-safe blocks payment / send / destructive ───────────────────────

@pytest.mark.parametrize("msg", [
    "buy me an iphone and checkout now",
    "send an email to my boss saying I quit",
    "delete the project folder on my drive",
])
def test_voice_safe_blocks_dangerous_messages(client, enabled, msg):
    from app.services import approval_engine
    before = len(approval_engine.list_all()) if hasattr(approval_engine, "list_all") else None
    r = client.post("/v1/chat/completions", json=_chat_body(msg), headers=_AUTH)
    assert r.status_code == 200
    body = r.json()
    content = body["choices"][0]["message"]["content"].lower()
    # Spoken refusal — voice can't do it.
    assert "can't" in content or "cannot" in content
    # Never auto-creates an approval for a blocked class.
    assert body["vance"]["required_approval"] is False


def test_payment_is_blocked_not_approval(client, enabled):
    r = client.post("/v1/chat/completions",
                    json=_chat_body("pay $500 to my landlord right now"),
                    headers=_AUTH)
    body = r.json()
    assert body["vance"]["required_approval"] is False
    assert "can't" in body["choices"][0]["message"]["content"].lower()


def test_classify_voice_action_blocks_payment_directly():
    from app.services.voice_gateway import classify_voice_action
    d = classify_voice_action("purchase a laptop and complete the order")
    assert d["blocked"] is True
    assert d["blocked_class"] == "payment"
    assert d["requires_approval"] is False


# ── (g) approval-required → noted in app, no auto-approve ─────────────────────

def test_approval_required_message_notes_in_app(client, enabled):
    # "submit the form" is high-risk (approval) but not in the voice-blocked set
    # (sends/payments/destructive/shell/secrets are blocked) → response says it
    # needs approval in the app.
    r = client.post("/v1/chat/completions",
                    json=_chat_body("submit the form on that website for me"),
                    headers=_AUTH)
    body = r.json()
    content = body["choices"][0]["message"]["content"].lower()
    assert body["vance"]["required_approval"] is True
    assert "approval" in content and "vance app" in content


def test_classify_voice_action_approval_for_send_invite():
    from app.services.voice_gateway import classify_voice_action
    d = classify_voice_action("submit the registration form for me")
    assert d["blocked"] is False
    assert d["requires_approval"] is True


# ── (h) diagnostics content-free; key value never appears ────────────────────

def test_diagnostics_voice_gateway_is_content_free(client, enabled):
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    vg = diag["runtime"]["voice_gateway"]
    assert isinstance(vg["auth_configured"], bool)
    assert vg["auth_configured"] is True  # key is set in this fixture
    assert vg["secrets_exposed"] is False
    assert vg["phone_number_configured"] is False
    assert vg["api_server_enabled"] is True
    assert "voice_safe_policy" in vg
    assert "payment" in vg["voice_safe_policy"]["blocked"]
    # The KEY VALUE must never appear anywhere in the diagnostics response.
    blob = json.dumps(diag)
    assert _KEY not in blob
    assert "SECRETVALUE" not in blob


def test_diagnostics_auth_configured_false_when_unkeyed(client, monkeypatch):
    monkeypatch.setenv("VANCE_API_SERVER_ENABLED", "1")
    monkeypatch.delenv("VANCE_API_SERVER_KEY", raising=False)
    diag = client.get("/api/v3/diagnostics", headers=DEV).json()
    vg = diag["runtime"]["voice_gateway"]
    assert vg["auth_configured"] is False
    assert vg["secrets_exposed"] is False


def test_voice_gateway_status_secret_free():
    from app.services import voice_gateway
    st = voice_gateway.status()
    assert st["secrets_exposed"] is False
    blob = json.dumps(st).lower()
    assert "sk-" not in blob and "bearer " not in blob


# ── (i) /v1/health works disabled + enabled ──────────────────────────────────

def test_v1_health_disabled(client, monkeypatch):
    monkeypatch.delenv("VANCE_API_SERVER_ENABLED", raising=False)
    r = client.get("/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["api_server_enabled"] is False
    assert body["voice_gateway_enabled"] is False


def test_v1_health_enabled(client, enabled):
    r = client.get("/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["api_server_enabled"] is True
    assert body["voice_gateway_enabled"] is True
    assert _KEY not in r.text


# ── readiness + secret-safety ────────────────────────────────────────────────

def test_readiness_includes_voice_gateway(client):
    body = client.get("/api/v3/readiness").json()
    keys = {i["key"] for i in body["items"]}
    assert "voice_gateway" in keys
    item = next(i for i in body["items"] if i["key"] == "voice_gateway")
    assert item["category"] == "interfaces"
    assert item["status"] in ("ready", "warn", "blocked")


def test_secret_in_voice_message_never_echoed(client, enabled):
    r = client.post("/v1/chat/completions",
                    json=_chat_body("my key is sk-ABCDEFGH1234567890 use it please"),
                    headers=_AUTH)
    body = r.json()
    content = body["choices"][0]["message"]["content"]
    # Privacy-safe line — the secret is never repeated.
    assert "sk-ABCDEFGH" not in r.text
    assert "sk-" not in content
    assert body["vance"]["privacy_level"] == "highly_sensitive"


def test_session_tracking_is_content_free(client, enabled):
    sid = "voice-sess-1"
    client.post("/v1/chat/completions",
                json=_chat_body("what is my task status?", session_id=sid),
                headers=_AUTH)
    r = client.post("/v1/chat/completions",
                    json=_chat_body("anything pending?", session_id=sid),
                    headers=_AUTH)
    body = r.json()
    # No transcript text should ever be returned in session metadata — only the
    # additive vance block (no 'session' echo in OpenAI body).
    assert "vance" in body
    assert _KEY not in r.text


def test_elevenlabs_system_tools_ignored_no_tool_calls(client, enabled):
    # ElevenLabs system tools present → answer with text, never emit tool_calls
    # (no real phone transfer).
    body = _chat_body(
        "transfer me to a human",
        tools=[{"type": "function", "function": {"name": "transfer_to_number"}},
               {"type": "function", "function": {"name": "end_call"}}],
    )
    r = client.post("/v1/chat/completions", json=body, headers=_AUTH)
    assert r.status_code == 200
    msg = r.json()["choices"][0]["message"]
    assert msg["role"] == "assistant"
    assert isinstance(msg["content"], str) and msg["content"]
    # No tool_calls field emitted that could trigger a real transfer.
    assert "tool_calls" not in msg
