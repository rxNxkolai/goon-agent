"""Tests for agent design (POST /api/v3/agents/design).

No real Ollama daemon: the local provider's `complete` and the status view are
monkeypatched so the path is provable offline. Proves:
  * happy path returns {ok:true, agent:{...}} with the authored fields;
  * the spec is coerced to safe, valid values (bad role/avatar/autonomy/tools/
    color are clamped; autonomy can never exceed AUTO_SAFE);
  * name collisions with the existing team are de-duplicated;
  * code-fenced / chatter-wrapped JSON is still parsed;
  * empty brief is rejected without calling the model;
  * no local model -> {ok:false, reason:"no_local_model"} (no fabricated spec);
  * unparseable model output is honest;
  * auth is required; GET /design/status reports availability.
"""

from __future__ import annotations

import json
import re

import pytest

from app.services.providers import ollama_provider

DEV = {"Authorization": "Bearer dev-token"}

_GOOD = {
    "name": "Scout",
    "role": "research",
    "avatar_type": "scholar",
    "accent_hex": "#5D7A99",
    "description": "Finds and summarizes sources with citations.",
    "personality": "I dig deep, check primary sources, and cite everything.",
    "tools_allowed": ["research", "browser", "notes"],
    "autonomy_level": "AUTO_SAFE",
}


@pytest.fixture(autouse=True)
def _clean():
    ollama_provider._reset_probe_cache()
    yield
    ollama_provider._reset_probe_cache()


def _patch_complete(monkeypatch, result, capture=None):
    def fake_complete(request):
        if capture is not None:
            capture.append(request)
        return result(request) if callable(result) else result
    monkeypatch.setattr(ollama_provider.OLLAMA_PROVIDER, "complete", fake_complete)


# -- happy path ---------------------------------------------------------------

def test_design_ok_returns_authored_spec(client, monkeypatch):
    calls: list[dict] = []
    _patch_complete(monkeypatch,
                    {"ok": True, "text": json.dumps(_GOOD), "model": "qwen2.5:7b"},
                    capture=calls)
    res = client.post("/api/v3/agents/design",
                      json={"brief": "an agent that researches competitors"},
                      headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    a = body["agent"]
    assert a["name"] == "Scout"
    assert a["role"] == "research"
    assert a["avatar_type"] == "scholar"
    assert a["accent_hex"] == "#5D7A99"
    assert a["system_instructions"] == _GOOD["personality"]
    assert a["tools_allowed"] == ["research", "browser", "notes"]
    assert a["autonomy_level"] == "AUTO_SAFE"
    assert body["provider"] == "ollama"
    # The brief is sent as the prompt with a non-empty design system prompt.
    assert len(calls) == 1
    assert "researches competitors" in calls[0]["prompt"]
    assert isinstance(calls[0]["system"], str) and calls[0]["system"]


# -- coercion + safety --------------------------------------------------------

def test_invalid_fields_are_coerced_to_safe_values(client, monkeypatch):
    bad = {
        "name": "Hex",
        "role": "wizard",                 # not a real role -> custom
        "avatar_type": "dragon",          # not a real type -> role default (neutral)
        "accent_hex": "not-a-hex",        # invalid -> deterministic palette pick
        "description": "does magic",
        "personality": "abracadabra",
        "tools_allowed": ["email", "frobnicate", "email"],  # filter + dedup
        "autonomy_level": "POWER",        # too high -> ASK_ALWAYS
    }
    _patch_complete(monkeypatch, {"ok": True, "text": json.dumps(bad), "model": "m"})
    res = client.post("/api/v3/agents/design",
                      json={"brief": "x"}, headers=DEV)
    a = res.json()["agent"]
    assert a["role"] == "custom"
    assert a["avatar_type"] == "neutral"
    assert a["autonomy_level"] == "ASK_ALWAYS"
    assert a["tools_allowed"] == ["email"]
    assert re.fullmatch(r"#[0-9a-fA-F]{6}", a["accent_hex"])


def test_autonomy_never_exceeds_auto_safe(client, monkeypatch):
    for level in ("AUTO_MEDIUM", "POWER", "FULL", ""):
        spec = {**_GOOD, "autonomy_level": level}
        _patch_complete(monkeypatch, {"ok": True, "text": json.dumps(spec)})
        res = client.post("/api/v3/agents/design", json={"brief": "x"}, headers=DEV)
        assert res.json()["agent"]["autonomy_level"] in ("ASK_ALWAYS", "AUTO_SAFE")


def test_name_collision_is_deduped(client, monkeypatch):
    _patch_complete(monkeypatch, {"ok": True, "text": json.dumps(_GOOD)})
    res = client.post("/api/v3/agents/design",
                      json={"brief": "x", "existing_names": ["Scout", "Scout 2"]},
                      headers=DEV)
    assert res.json()["agent"]["name"] == "Scout 3"


def test_code_fenced_json_is_parsed(client, monkeypatch):
    fenced = "Here you go:\n```json\n" + json.dumps(_GOOD) + "\n```\nHope that helps!"
    _patch_complete(monkeypatch, {"ok": True, "text": fenced})
    res = client.post("/api/v3/agents/design", json={"brief": "x"}, headers=DEV)
    body = res.json()
    assert body["ok"] is True
    assert body["agent"]["name"] == "Scout"


# -- honest failure modes -----------------------------------------------------

def test_empty_brief_is_rejected_without_calling_model(client, monkeypatch):
    calls: list[dict] = []
    _patch_complete(monkeypatch, {"ok": True, "text": json.dumps(_GOOD)}, capture=calls)
    res = client.post("/api/v3/agents/design", json={"brief": "   "}, headers=DEV)
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "empty_brief"
    assert calls == []


def test_no_local_model_is_honest(client, monkeypatch):
    for reason in ("ollama_disabled", "ollama_unreachable", "ollama_no_model"):
        _patch_complete(monkeypatch, {"ok": False, "reason": reason})
        res = client.post("/api/v3/agents/design", json={"brief": "x"}, headers=DEV)
        body = res.json()
        assert body["ok"] is False
        assert body["reason"] == "no_local_model", reason
        assert "agent" not in body


def test_unparseable_output_is_honest(client, monkeypatch):
    _patch_complete(monkeypatch, {"ok": True, "text": "sorry, I cannot do that"})
    res = client.post("/api/v3/agents/design", json={"brief": "x"}, headers=DEV)
    body = res.json()
    assert body["ok"] is False
    assert body["reason"] == "unparseable"
    assert "agent" not in body


# -- auth + diagnostics -------------------------------------------------------

def test_requires_auth(client):
    res = client.post("/api/v3/agents/design", json={"brief": "x"})
    assert res.status_code == 401


def test_status_reports_unavailable_when_no_local_model(client, monkeypatch):
    monkeypatch.setattr(ollama_provider, "status", lambda: {"available": False})
    res = client.get("/api/v3/agents/design/status", headers=DEV)
    body = res.json()
    assert body["available"] is False
    assert body["reason"] == "no_local_model"


def test_status_reports_available_when_local_model_present(client, monkeypatch):
    monkeypatch.setattr(ollama_provider, "status",
                        lambda: {"available": True, "usable_models": ["qwen2.5:7b"]})
    res = client.get("/api/v3/agents/design/status", headers=DEV)
    body = res.json()
    assert body["available"] is True
    assert body["reason"] is None
