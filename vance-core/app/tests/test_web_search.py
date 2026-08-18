"""Web search tests — honest disabled path + mocked real path.

Tests run with VANCE_DISABLE_OPENCLAW=1 (conftest), so the default behaviour is
the honest 'disabled' path. The real path is exercised by monkeypatching the
gateway invoke — no live gateway, no network, no fake results leaking into the
disabled path.
"""

from __future__ import annotations

import pytest

from app.services import web_search as ws
from app.services.openclaw_http import OpenClawResult

DEV = {"Authorization": "Bearer dev-token"}


async def test_disabled_when_openclaw_off():
    # conftest sets VANCE_DISABLE_OPENCLAW=1 → honest disabled, no results.
    out = await ws.WEB_SEARCH.search("best laptop 2026", limit=5)
    assert out["ok"] is False
    assert out["status"] == "disabled"
    assert out["results"] == [] and out["count"] == 0
    assert "VANCE_DISABLE_OPENCLAW" in out["reason"]


async def test_empty_query_rejected():
    out = await ws.WEB_SEARCH.search("   ")
    assert out["ok"] is False and out["status"] == "error"


async def test_real_results_normalized(monkeypatch):
    monkeypatch.setattr(ws, "openclaw_disabled", lambda: False)

    async def fake_invoke(tool, args, **kw):
        assert tool == "web_search"
        assert args["query"]
        return OpenClawResult(ok=True, status_code=200, data={"results": [
            {"title": "Example", "url": "https://example.com/a", "snippet": "hello"},
            {"name": "Other", "link": "https://other.io/b", "description": "world"},
        ]})

    monkeypatch.setattr(ws.OPENCLAW_HTTP, "tools_invoke", fake_invoke)
    monkeypatch.setattr(ws, "browser_allowed_domains", lambda: ("example.com",))

    out = await ws.WEB_SEARCH.search("hello world", limit=5)
    assert out["ok"] is True and out["status"] == "ok"
    assert out["count"] == 2
    assert out["untrusted_content"] is True
    assert out["results"][0]["url"] == "https://example.com/a"
    assert out["results"][0]["domain_allowlisted"] is True   # example.com allow-listed
    assert out["results"][1]["domain_allowlisted"] is False  # other.io not


async def test_openclaw_nested_shape_and_marker_strip(monkeypatch):
    # The REAL OpenClaw web_search shape: {ok, result:{content, details:{results:[...]}}},
    # with titles wrapped in <<<EXTERNAL_UNTRUSTED_CONTENT ...>>> markers. The
    # normalizer must unwrap result.details.results AND strip the markers.
    monkeypatch.setattr(ws, "openclaw_disabled", lambda: False)
    monkeypatch.setattr(ws, "browser_allowed_domains", lambda: ())

    async def fake_invoke(tool, args, **kw):
        return OpenClawResult(ok=True, status_code=200, data={
            "ok": True,
            "result": {
                "content": [{"type": "text", "text": "envelope"}],
                "details": {"query": "py", "provider": "duckduckgo", "count": 2,
                            "results": [
                                {"title": '<<<EXTERNAL_UNTRUSTED_CONTENT id="a">>>Python.org',
                                 "url": "https://www.python.org/", "snippet": "official site"},
                                {"title": "W3Schools", "url": "https://www.w3schools.com/python/",
                                 "snippet": "tutorial"},
                            ]}}})

    monkeypatch.setattr(ws.OPENCLAW_HTTP, "tools_invoke", fake_invoke)
    out = await ws.WEB_SEARCH.search("python", limit=5)
    assert out["ok"] is True and out["count"] == 2, out
    assert out["results"][0]["url"] == "https://www.python.org/"
    assert out["results"][0]["title"] == "Python.org"  # marker stripped
    assert "EXTERNAL_UNTRUSTED_CONTENT" not in out["results"][0]["title"]


async def test_source_prefix_stripped_and_ads_filtered(monkeypatch):
    monkeypatch.setattr(ws, "openclaw_disabled", lambda: False)
    monkeypatch.setattr(ws, "browser_allowed_domains", lambda: ())

    async def fake_invoke(tool, args, **kw):
        return OpenClawResult(ok=True, status_code=200, data={"ok": True, "result": {
            "details": {"results": [
                # ad/redirect result — must be filtered from default results
                {"title": "Source: Web Search\n---\nLearn to Code",
                 "url": "https://duckduckgo.com/y.js?ad_domain=skillshare.com&ad_provider=bingv7aa",
                 "snippet": "Source: Web Search\n---\nsponsored"},
                # real result with a Source: prefix to strip
                {"title": "Source: Web Search\n---\nWelcome to Python",
                 "url": "https://www.python.org/", "snippet": "the official site"},
            ]}}})

    monkeypatch.setattr(ws.OPENCLAW_HTTP, "tools_invoke", fake_invoke)
    out = await ws.WEB_SEARCH.search("python", limit=5)
    assert out["ok"] is True
    assert out["ads_filtered"] == 1
    assert out["count"] == 1                       # only the real result remains
    assert out["untrusted_content"] is True        # still honestly untrusted
    r = out["results"][0]
    assert r["url"] == "https://www.python.org/"
    assert r["title"] == "Welcome to Python"        # "Source: Web Search\n---\n" stripped
    assert r["is_ad"] is False
    assert "Source:" not in r["title"] and "---" not in r["title"]


def test_is_ad_detects_ddg_redirects():
    assert ws._is_ad("https://duckduckgo.com/y.js?ad_domain=x") is True
    assert ws._is_ad("https://www.bing.com/aclick?ld=abc") is True
    assert ws._is_ad("https://www.python.org/") is False
    assert ws._is_ad("https://en.wikipedia.org/wiki/Python") is False


async def test_tool_error_is_unavailable_not_fake(monkeypatch):
    monkeypatch.setattr(ws, "openclaw_disabled", lambda: False)

    async def fail_invoke(tool, args, **kw):
        return OpenClawResult(ok=False, status_code=500, error="tool exploded")

    monkeypatch.setattr(ws.OPENCLAW_HTTP, "tools_invoke", fail_invoke)
    out = await ws.WEB_SEARCH.search("anything")
    assert out["ok"] is False and out["status"] == "unavailable"
    assert out["results"] == []


async def test_secrets_redacted_in_results(monkeypatch):
    monkeypatch.setattr(ws, "openclaw_disabled", lambda: False)

    async def leaky_invoke(tool, args, **kw):
        return OpenClawResult(ok=True, status_code=200, data={"results": [
            {"title": "x", "url": "https://x.io", "snippet": "token sk-ant-LEAKED12345678"},
        ]})

    monkeypatch.setattr(ws.OPENCLAW_HTTP, "tools_invoke", leaky_invoke)
    out = await ws.WEB_SEARCH.search("q")
    assert "LEAKED" not in out["results"][0]["snippet"]


def test_status_shape():
    st = ws.WEB_SEARCH.status()
    assert st["provider"] == "openclaw:web_search"
    assert st["is_scraper"] is False


# --- route surface ----------------------------------------------------------

def test_search_route_disabled_is_honest(client):
    r = client.post("/api/v3/search", json={"query": "vance ai"}, headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["task_id"]
    assert body["ok"] is False and body["status"] == "disabled"  # gateway off in tests
    # a durable receipt/task was still recorded
    rec = client.get(f"/api/v3/tasks/{body['task_id']}/receipt", headers=DEV)
    assert rec.status_code == 200
    # honest: a failed/disabled search must not claim success
    ev = rec.json()["receipt"]["evidence"]
    assert ev["supports_success_claim"] is False


def test_search_status_route(client):
    r = client.get("/api/v3/search/status", headers=DEV)
    assert r.status_code == 200 and r.json()["is_scraper"] is False
    assert client.get("/api/v3/search/status").status_code in (401, 403)
