"""Memory inbox route tests — exercise the auth-gated endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.services.memory_inbox import MEMORY_INBOX


_HEADERS = {"Authorization": "Bearer dev-token"}


def test_pending_endpoint_returns_empty_then_after_stage(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    # Stage via the dev endpoint.
    r = client.post("/api/v3/memory/stage",
                    json={"content": "user prefers metric units",
                          "task_id": "task_route_test"},
                    headers=_HEADERS)
    assert r.status_code == 200, r.text
    item_id = r.json()["item"]["id"]
    # List pending — our staged item should be there.
    r = client.get("/api/v3/memory/pending", headers=_HEADERS)
    assert r.status_code == 200
    body = r.json()
    assert body["count"] >= 1
    assert any(i["id"] == item_id for i in body["items"])
    # Approve.
    r = client.post(f"/api/v3/memory/{item_id}/approve",
                    json={"reason": "ack"}, headers=_HEADERS)
    assert r.status_code == 200
    assert r.json()["item"]["status"] == "approved"


def test_reject_marks_rejected(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    r = client.post("/api/v3/memory/stage",
                    json={"content": "to be rejected"}, headers=_HEADERS)
    item_id = r.json()["item"]["id"]
    r = client.post(f"/api/v3/memory/{item_id}/reject",
                    json={"reason": "not useful"}, headers=_HEADERS)
    assert r.status_code == 200
    assert r.json()["item"]["status"] == "rejected"


def test_endpoints_reject_unauth(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    r = client.get("/api/v3/memory/pending")  # no Authorization header
    assert r.status_code == 401


def test_stage_rejects_empty_content(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    r = client.post("/api/v3/memory/stage", json={"content": "   "},
                    headers=_HEADERS)
    assert r.status_code == 400


def test_approve_unknown_returns_404(monkeypatch):
    monkeypatch.setenv("VANCE_DEV_MODE", "1")
    client = TestClient(app)
    r = client.post("/api/v3/memory/mem_doesnotexist/approve",
                    json={}, headers=_HEADERS)
    assert r.status_code == 404
