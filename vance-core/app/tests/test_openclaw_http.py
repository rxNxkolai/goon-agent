"""OpenClaw HTTP client — result normalization + no-secret-leak."""

from __future__ import annotations

import httpx
import pytest

from app.services import openclaw_http
from app.services.openclaw_http import OpenClawHttpClient, _safe_error


@pytest.mark.asyncio
async def test_disabled_fast_fail(monkeypatch):
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "1")
    c = OpenClawHttpClient()
    r = await c.tools_invoke("exec", {"command": "notepad.exe"})
    assert r.ok is False
    assert r.status_code == 0
    assert "disabled" in (r.error or "")


@pytest.mark.asyncio
async def test_ok_result_shape(monkeypatch):
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "0")

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization", "").startswith("Bearer ")
        return httpx.Response(200, json={"ok": True, "result": {"pid": 1234}})

    transport = httpx.MockTransport(handler)
    real = httpx.AsyncClient

    def fake_client(*a, **k):
        k["transport"] = transport
        return real(*a, **k)

    monkeypatch.setattr(openclaw_http.httpx, "AsyncClient", fake_client)
    c = OpenClawHttpClient()
    r = await c.tools_invoke("exec", {"command": "notepad.exe"})
    assert r.ok is True
    assert r.status_code == 200
    assert r.data["result"]["pid"] == 1234
    assert r.latency_ms >= 0
    # The normalized result must not echo any Authorization/secret material.
    assert "Bearer" not in str(r.as_dict())


@pytest.mark.asyncio
async def test_error_normalized_no_leak(monkeypatch):
    monkeypatch.setenv("VANCE_DISABLE_OPENCLAW", "0")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"ok": False,
                                         "error": {"type": "forbidden",
                                                   "message": "missing scope: agent"}})

    transport = httpx.MockTransport(handler)
    real = httpx.AsyncClient
    monkeypatch.setattr(openclaw_http.httpx, "AsyncClient",
                        lambda *a, **k: real(*a, transport=transport, **k))
    c = OpenClawHttpClient()
    r = await c.tools_invoke("exec", {})
    assert r.ok is False
    assert r.status_code == 403
    assert "missing scope" in (r.error or "")


def test_safe_error_extraction():
    assert _safe_error({"error": {"message": "boom"}}) == "boom"
    assert _safe_error({"error": "plain"}) == "plain"
    assert _safe_error({"message": "m"}) == "m"
    assert _safe_error({"nothing": 1}) is None
