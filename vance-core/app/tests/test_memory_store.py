"""Growing memory v1 (Curator patterns) — FTS5 recall, flag-gated.

Uses a fresh temp store per test (no pollution of the real memory.db). Proves:
add+recall, archive-not-delete, pinned-bypass, source linkage, recall
transparency, and flag-off = honest empty (no behavior change).
"""

from __future__ import annotations

import pytest

from app.services.memory_store import MemoryStore

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def store(tmp_path):
    return MemoryStore(tmp_path / "mem.db")


def test_add_and_recall(store):
    mid = store.add("user prefers dark mode and concise answers",
                    task_id="task_1", receipt_id="task_1")
    assert mid and mid.startswith("mem_")
    hits = store.recall("dark mode")
    assert len(hits) == 1
    h = hits[0]
    assert "dark mode" in h["content"]
    assert h["source"]["task_id"] == "task_1"       # source linkage
    assert h["source"]["receipt_id"] == "task_1"
    assert "rank" in h                               # recall transparency


def test_empty_store_recall_is_empty(store):
    assert store.recall("anything") == []


def test_archive_not_delete_excludes_from_recall(store):
    mid = store.add("temporary fact about widgets")
    assert store.recall("widgets")
    assert store.archive(mid) is True
    assert store.recall("widgets") == []                 # archived → not recalled
    assert store.count(active_only=False) == 1           # but NOT deleted
    assert store.recall("widgets", include_archived=True)  # still retrievable


def test_pinned_bypass_never_archived(store):
    mid = store.add("CRITICAL: always greet the user by name", pinned=True)
    assert store.archive(mid) is False                   # pinned can't be archived
    assert store.recall("greet")                         # still recalled


def test_recall_at_task_start_flag_off_is_empty(store, monkeypatch):
    monkeypatch.delenv("VANCE_MEMORY_RECALL_ENABLED", raising=False)
    store.add("user is in NYC")
    out = store.recall_at_task_start("where is the user")
    assert out["enabled"] is False and out["recalled"] == []
    assert out["reason"] == "recall_disabled"


def test_recall_at_task_start_flag_on(store, monkeypatch):
    monkeypatch.setenv("VANCE_MEMORY_RECALL_ENABLED", "1")
    store.add("user is in NYC and prefers metric units")
    out = store.recall_at_task_start("units preference")
    assert out["enabled"] is True
    assert out["count"] >= 1


def test_status_reports_backend_and_flag(store, monkeypatch):
    monkeypatch.setenv("VANCE_MEMORY_RECALL_ENABLED", "1")
    st = store.status()
    assert st["backend"] in ("fts5", "like")
    assert st["recall_enabled"] is True
    assert "archive-not-delete" in st["patterns"]


def test_recall_endpoint_flag_off(client, monkeypatch):
    monkeypatch.delenv("VANCE_MEMORY_RECALL_ENABLED", raising=False)
    r = client.get("/api/v3/memory/recall?q=test", headers=DEV)
    assert r.status_code == 200 and r.json()["enabled"] is False


def test_diagnostics_include_memory_store(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "memory_store" in rt
    assert rt["memory_store"]["backend"] in ("fts5", "like", "unavailable")
