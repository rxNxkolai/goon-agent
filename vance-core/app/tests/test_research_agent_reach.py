"""Tests for the consent-gated Agent-Reach research provider (R7).

Fully hermetic: no real `agent-reach` CLI, no network, no subprocess actually
spawned. `shutil.which` is monkeypatched to control "installed" state and the
subprocess seams are monkeypatched to return canned CLI output.

Covers:
  (1) status() reports honest needs-setup when the CLI is absent.
  (2) consent gating: search refuses with an honest reason when consent is off.
  (3) output parsing: a stubbed CLI result normalizes to {title,url,snippet,source}.
  (4) honest reason when the requested platform is unconfigured.
  (5) status() parses `agent-reach doctor --json` into per-platform availability.
  (6) route POST /api/v3/search/agent-reach is consent-gated end-to-end.
"""

from __future__ import annotations

import json
import subprocess

import pytest

from app.services import research_agent_reach as ar
from app.tests.conftest import DEV


# ── consent helpers (flip the RUNTIME flag, restore after) ────────────────────

@pytest.fixture()
def consent_off(monkeypatch):
    from app.routes import search as search_route
    monkeypatch.setitem(search_route._agent_reach_consent, "granted", False)
    yield


@pytest.fixture()
def consent_on(monkeypatch):
    from app.routes import search as search_route
    monkeypatch.setitem(search_route._agent_reach_consent, "granted", True)
    yield


def _fresh_provider() -> ar.ResearchAgentReach:
    """A clean provider instance so last_* state never bleeds across tests."""
    return ar.ResearchAgentReach()


# Canonical `agent-reach doctor --json` shape (agent_reach/doctor.py:27-34):
# dict keyed by platform name -> {status, name, message, tier, backends,
# active_backend}.
def _doctor_json(web_ok: bool = True, twitter_ok: bool = False) -> str:
    return json.dumps({
        "web": {
            "status": "ok" if web_ok else "off",
            "name": "Web / Exa search",
            "message": "ready" if web_ok else "not configured",
            "tier": 0, "backends": ["exa", "jina"], "active_backend": "exa",
        },
        "twitter": {
            "status": "ok" if twitter_ok else "off",
            "name": "Twitter",
            "message": "ready" if twitter_ok else "twitter-cli not installed; "
                       "run pipx install twitter-cli",
            "tier": 1, "backends": ["twitter-cli"],
            "active_backend": "twitter-cli" if twitter_ok else None,
        },
    })


# ---------------------------------------------------------------------------
# (1) status() — honest needs-setup when the CLI is absent
# ---------------------------------------------------------------------------

def test_status_needs_setup_when_cli_absent(monkeypatch, consent_on):
    # CLI not on PATH (and no override).
    monkeypatch.setattr(ar.shutil, "which", lambda _name: None)
    monkeypatch.setattr(ar, "agent_reach_bin", lambda: "")

    st = _fresh_provider().status()

    assert st["provider"] == "agent-reach"
    assert st["installed"] is False
    assert st["ready"] is False
    assert st["reason"] == "not_installed"
    assert st["platforms"] == []
    # Honest install hint mentions the pip install path.
    assert "pip install agent-reach" in st["setup_hint"]


# ---------------------------------------------------------------------------
# (2) consent gating — search refuses with an honest reason when consent off
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_search_refuses_without_consent(monkeypatch, consent_off):
    # Even if the CLI were installed, no consent => refuse BEFORE any shell run.
    monkeypatch.setattr(ar.shutil, "which", lambda _name: "/usr/bin/agent-reach")

    # Guard: assert no subprocess is ever spawned on the refusal path.
    def _boom(*_a, **_k):
        raise AssertionError("subprocess must not run without consent")

    monkeypatch.setattr(subprocess, "run", _boom)

    res = await _fresh_provider().search("anything", platform="web")

    assert res["ok"] is False
    assert res["reason"] == "consent_required"
    assert "not enabled" in res["message"].lower()
    assert res["results"] == []


# ---------------------------------------------------------------------------
# (3) output parsing — stubbed CLI result normalizes to clean records
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_search_parses_stubbed_cli_output(monkeypatch, consent_on):
    monkeypatch.setattr(ar.shutil, "which", lambda _name: "/usr/bin/agent-reach")

    # doctor (sync subprocess.run) confirms 'web' is ok.
    def _fake_run(argv, **_kw):
        assert argv[1:] == ["doctor", "--json"]
        return subprocess.CompletedProcess(argv, 0, stdout=_doctor_json(web_ok=True),
                                           stderr="")
    monkeypatch.setattr(subprocess, "run", _fake_run)

    # search (async create_subprocess_exec) returns canned JSON results.
    search_payload = json.dumps({"results": [
        {"title": "Result One", "url": "https://example.com/1",
         "snippet": "first snippet", "source": "exa"},
        {"title": "Result Two", "url": "https://example.com/2",
         "description": "second snippet"},
    ]})

    class _FakeProc:
        returncode = 0

        async def communicate(self):
            return (search_payload.encode("utf-8"), b"")

    async def _fake_exec(*_argv, **_kw):
        # Assert it's an args LIST (no shell string interpolation of the query).
        assert "search" in _argv
        assert "anything" in _argv  # query passed as a discrete list arg
        return _FakeProc()

    monkeypatch.setattr(ar.asyncio, "create_subprocess_exec", _fake_exec)

    res = await _fresh_provider().search("anything", platform="web", limit=5)

    assert res["ok"] is True
    assert res["platform"] == "web"
    assert res["count"] == 2
    assert res["untrusted_content"] is True
    first = res["results"][0]
    assert set(first.keys()) == {"title", "url", "snippet", "source"}
    assert first["title"] == "Result One"
    assert first["url"] == "https://example.com/1"
    # Second item used `description` -> snippet, source fell back to platform.
    assert res["results"][1]["snippet"] == "second snippet"
    assert res["results"][1]["source"] == "web"


# ---------------------------------------------------------------------------
# (4) honest reason when the requested platform is unconfigured
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_search_platform_unconfigured(monkeypatch, consent_on):
    monkeypatch.setattr(ar.shutil, "which", lambda _name: "/usr/bin/agent-reach")

    # doctor: twitter present but NOT ok.
    def _fake_run(argv, **_kw):
        return subprocess.CompletedProcess(argv, 0,
                                           stdout=_doctor_json(twitter_ok=False),
                                           stderr="")
    monkeypatch.setattr(subprocess, "run", _fake_run)

    # The search subprocess must never be reached for an unconfigured platform.
    async def _boom(*_a, **_k):
        raise AssertionError("must not search an unconfigured platform")
    monkeypatch.setattr(ar.asyncio, "create_subprocess_exec", _boom)

    res = await _fresh_provider().search("musk", platform="twitter")

    assert res["ok"] is False
    assert res["reason"] == "platform_unconfigured"
    assert res["results"] == []
    # Surfaces the honest doctor fix hint, not a fabricated success.
    assert "twitter-cli" in res["message"].lower()


# ---------------------------------------------------------------------------
# (5) status() parses doctor --json into per-platform availability
# ---------------------------------------------------------------------------

def test_status_parses_doctor_platforms(monkeypatch, consent_on):
    monkeypatch.setattr(ar.shutil, "which", lambda _name: "/usr/bin/agent-reach")

    def _fake_run(argv, **_kw):
        return subprocess.CompletedProcess(argv, 0,
                                           stdout=_doctor_json(web_ok=True,
                                                               twitter_ok=False),
                                           stderr="")
    monkeypatch.setattr(subprocess, "run", _fake_run)

    st = _fresh_provider().status()

    assert st["installed"] is True
    assert st["any_platform_up"] is True
    assert st["ready"] is True          # consent on + >=1 platform up
    names = {p["name"]: p for p in st["platforms"]}
    assert names["web"]["status"] == "ok"
    assert names["twitter"]["status"] == "off"
    # Cookie-using platform is flagged so the UI can warn.
    assert names["twitter"]["uses_cookies"] is True
    assert names["web"]["uses_cookies"] is False


def test_status_consent_required_even_when_installed(monkeypatch, consent_off):
    monkeypatch.setattr(ar.shutil, "which", lambda _name: "/usr/bin/agent-reach")

    def _fake_run(argv, **_kw):
        return subprocess.CompletedProcess(argv, 0, stdout=_doctor_json(),
                                           stderr="")
    monkeypatch.setattr(subprocess, "run", _fake_run)

    st = _fresh_provider().status()
    assert st["installed"] is True
    assert st["ready"] is False
    assert st["reason"] == "consent_required"


# ---------------------------------------------------------------------------
# (6) route is consent-gated end-to-end (and consent flag flips at runtime)
# ---------------------------------------------------------------------------

def test_route_search_refuses_without_consent(client, monkeypatch):
    from app.routes import search as search_route
    monkeypatch.setitem(search_route._agent_reach_consent, "granted", False)
    # Belt-and-braces: CLI absent too.
    monkeypatch.setattr(ar.shutil, "which", lambda _name: None)

    r = client.post("/api/v3/search/agent-reach",
                    json={"query": "test", "platform": "web"}, headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is False
    assert body["reason"] == "consent_required"
    assert "task_id" in body  # still recorded as a (failed) task for auditability


def test_route_consent_toggle_roundtrip(client, monkeypatch):
    from app.routes import search as search_route
    monkeypatch.setitem(search_route._agent_reach_consent, "granted", False)

    # Off by default.
    assert client.get("/api/v3/search/agent-reach/consent",
                      headers=DEV).json() == {"granted": False}

    # Flip ON at runtime (no restart) via the POST the UI toggle calls.
    assert client.post("/api/v3/search/agent-reach/consent",
                       json={"granted": True}, headers=DEV).json() == {"granted": True}
    assert search_route.agent_reach_consent_granted() is True

    # Flip back OFF.
    assert client.post("/api/v3/search/agent-reach/consent",
                       json={"granted": False}, headers=DEV).json() == {"granted": False}


def test_route_status_reports_needs_setup_when_absent(client, monkeypatch):
    monkeypatch.setattr(ar.shutil, "which", lambda _name: None)
    r = client.get("/api/v3/search/agent-reach/status", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["installed"] is False
    assert body["reason"] in {"not_installed", "consent_required"}


# ---------------------------------------------------------------------------
# (7) readiness probe: warn (never blocked) when consent off
# ---------------------------------------------------------------------------

def test_readiness_agent_reach_warn_when_consent_off(monkeypatch):
    from app.routes import search as search_route
    monkeypatch.setitem(search_route._agent_reach_consent, "granted", False)
    monkeypatch.setattr(ar.shutil, "which", lambda _name: None)

    from app.services.readiness import run_readiness
    items = {i["key"]: i for i in run_readiness()["items"]}
    assert "agent_reach" in items
    item = items["agent_reach"]
    assert item["status"] == "warn"      # optional, never blocked
    assert item["category"] == "interfaces"
    assert "Connections" in item["hint"]
