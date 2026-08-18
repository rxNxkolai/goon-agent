"""Tests for prompt-assist composer transforms (POST /api/v3/text/transform).

No real Ollama daemon: the local provider's `complete` and the status view are
monkeypatched so the path is provable offline. Proves:
  * happy path returns {ok:true, text:<rewrite>} for each mode and the correct
    per-mode system prompt is passed to the model;
  * empty text and invalid mode are honest 200 {ok:false} (caller keeps text);
  * no local model -> {ok:false, reason:"no_local_model"} (no fabrication, no
    cloud fallback);
  * an empty model rewrite is reported honestly (not passed through);
  * auth is required (401 without a bearer);
  * GET /status reports availability + modes.
"""

from __future__ import annotations

import pytest

from app.routes import text as text_routes
from app.services.providers import ollama_provider

DEV = {"Authorization": "Bearer dev-token"}
MODES = ["rewrite", "simplify", "specific", "shorter"]


@pytest.fixture(autouse=True)
def _clean():
    ollama_provider._reset_probe_cache()
    yield
    ollama_provider._reset_probe_cache()


def _patch_complete(monkeypatch, result, capture=None):
    """Patch the shared OLLAMA_PROVIDER.complete the route calls. `result` may be
    a dict or a callable(request)->dict. `capture` (list) records the request."""
    def fake_complete(request):
        if capture is not None:
            capture.append(request)
        return result(request) if callable(result) else result
    monkeypatch.setattr(ollama_provider.OLLAMA_PROVIDER, "complete", fake_complete)


# ── happy path ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize("mode", MODES)
def test_transform_ok_returns_improved_text(client, monkeypatch, mode):
    calls: list[dict] = []
    _patch_complete(
        monkeypatch,
        {"ok": True, "text": "  Improved draft.  ", "model": "llama3.2:latest"},
        capture=calls,
    )
    res = client.post("/api/v3/text/transform",
                      json={"text": "make this better pls", "mode": mode},
                      headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["text"] == "Improved draft."   # trimmed
    assert body["mode"] == mode
    assert body["provider"] == "ollama"
    # The user's draft is the prompt, and the per-mode system prompt is sent.
    assert len(calls) == 1
    assert calls[0]["prompt"] == "make this better pls"
    assert isinstance(calls[0]["system"], str) and calls[0]["system"]


def test_each_mode_sends_a_distinct_system_prompt(client, monkeypatch):
    seen: dict[str, str] = {}
    for mode in MODES:
        calls: list[dict] = []
        _patch_complete(monkeypatch, {"ok": True, "text": "x"}, capture=calls)
        client.post("/api/v3/text/transform",
                    json={"text": "hello there", "mode": mode}, headers=DEV)
        seen[mode] = calls[0]["system"]
    # All four modes are wired to different instructions.
    assert len(set(seen.values())) == len(MODES)


def test_system_prompts_forbid_em_dashes(client, monkeypatch):
    # House style: transformed copy must not introduce em dashes, and the
    # instruction itself stays clean.
    for prompt in text_routes._MODE_PROMPTS.values():
        assert "—" not in prompt  # em dash


# ── honest failure modes ────────────────────────────────────────────────────

def test_empty_text_is_rejected_without_calling_model(client, monkeypatch):
    calls: list[dict] = []
    _patch_complete(monkeypatch, {"ok": True, "text": "nope"}, capture=calls)
    res = client.post("/api/v3/text/transform",
                      json={"text": "   ", "mode": "rewrite"}, headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "empty_text"
    assert calls == []  # model never invoked for empty input


def test_invalid_mode_is_rejected(client, monkeypatch):
    calls: list[dict] = []
    _patch_complete(monkeypatch, {"ok": True, "text": "nope"}, capture=calls)
    res = client.post("/api/v3/text/transform",
                      json={"text": "hi", "mode": "translate"}, headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "invalid_mode"
    assert set(body["modes"]) == set(MODES)
    assert calls == []


def test_no_local_model_is_honest(client, monkeypatch):
    # Adapter disabled/unreachable/no-model all collapse to one calm reason.
    for reason in ("ollama_disabled", "ollama_unreachable", "ollama_no_model"):
        _patch_complete(monkeypatch, {"ok": False, "reason": reason,
                                      "provider": "ollama"})
        res = client.post("/api/v3/text/transform",
                          json={"text": "improve me", "mode": "rewrite"},
                          headers=DEV)
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is False
        assert body["reason"] == "no_local_model", reason
        assert "text" not in body  # never fabricates a rewrite


def test_empty_model_result_is_not_passed_through(client, monkeypatch):
    _patch_complete(monkeypatch, {"ok": True, "text": "   ", "model": "m"})
    res = client.post("/api/v3/text/transform",
                      json={"text": "improve me", "mode": "shorter"},
                      headers=DEV)
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "empty_result"


def test_generic_model_error_is_surfaced_honestly(client, monkeypatch):
    _patch_complete(monkeypatch, {"ok": False, "reason": "ollama_error",
                                  "provider": "ollama", "detail": "Boom"})
    res = client.post("/api/v3/text/transform",
                      json={"text": "improve me", "mode": "rewrite"},
                      headers=DEV)
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "ollama_error"


# ── auth + diagnostics ──────────────────────────────────────────────────────

def test_requires_auth(client):
    res = client.post("/api/v3/text/transform",
                      json={"text": "hi", "mode": "rewrite"})
    assert res.status_code == 401


def test_status_reports_unavailable_when_no_local_model(client, monkeypatch):
    monkeypatch.setattr(ollama_provider, "status",
                        lambda: {"available": False})
    res = client.get("/api/v3/text/status", headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["available"] is False
    assert body["reason"] == "no_local_model"
    assert set(body["modes"]) == set(MODES)


def test_status_reports_available_when_local_model_present(client, monkeypatch):
    monkeypatch.setattr(ollama_provider, "status",
                        lambda: {"available": True, "usable_models": ["llama3.2"]})
    res = client.get("/api/v3/text/status", headers=DEV)
    body = res.json()
    assert body["available"] is True
    assert body["reason"] is None
