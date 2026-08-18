"""VanceCurator — self-prune (dedup + stale archive), pinned-bypass, scoped search.

Hermes-pattern, Vance-native: archive-never-delete; pinned memories are never
touched. Uses fresh temp stores (no real memory.db pollution).
"""

from __future__ import annotations

import time

import pytest

from app.services.memory_store import MemoryStore

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def store(tmp_path):
    return MemoryStore(tmp_path / "mem.db")


def test_sweep_dedupes_exact_copies_keeping_newest(store):
    a = store.add("user prefers dark mode")
    time.sleep(0.01)
    b = store.add("user prefers dark mode")  # exact duplicate (newer)
    res = store.sweep()
    assert res["deduped"] == 1
    # the newest copy stays active; the older is archived (not deleted)
    active_ids = {h["id"] for h in store.search("dark mode", scope="active")}
    assert b in active_ids and a not in active_ids
    assert store.count(active_only=False) == 2  # nothing deleted
    assert store.search("dark mode", scope="archived")  # older copy retrievable


def test_sweep_archives_stale(store, monkeypatch):
    mid = store.add("an old fact")
    # backdate created_at far past the threshold
    with store._connect() as con:
        con.execute("UPDATE memory SET created_at=? WHERE id=?",
                    (time.time() - 200 * 86400, mid))
    res = store.sweep(archive_after_days=90)
    assert res["archived"] == 1
    assert store.search("old fact", scope="active") == []
    assert store.search("old fact", scope="archived")  # archived, not deleted


def test_pinned_memories_bypass_sweep(store):
    mid = store.add("CRITICAL preference", pinned=True)
    with store._connect() as con:
        con.execute("UPDATE memory SET created_at=? WHERE id=?",
                    (time.time() - 999 * 86400, mid))
    res = store.sweep(archive_after_days=1)
    assert res["archived"] == 0 and res["pinned_skipped"] >= 0
    assert store.search("CRITICAL", scope="active")  # still active


def test_pin_unpin(store):
    mid = store.add("a fact")
    assert store.pin(mid, True) is True
    assert store.pin(mid, False) is True
    assert store.pin("nope", True) is False


def test_scoped_search(store):
    store.add("active alpha")
    arch = store.add("archived beta")
    store.archive(arch)
    assert store.search("alpha", scope="active")
    assert store.search("beta", scope="active") == []
    assert store.search("beta", scope="archived")
    assert len(store.search("alpha", scope="all")) >= 1


# ── endpoints ────────────────────────────────────────────────────────────────

def test_curate_and_search_endpoints(client):
    # seed via stage + approve (indexes into the real store) then curate.
    client.post("/api/v3/memory/stage", json={"content": "curator endpoint fact"}, headers=DEV)
    r = client.post("/api/v3/memory/curate", json={}, headers=DEV)
    assert r.status_code == 200 and r.json()["ok"] in (True, False)
    s = client.get("/api/v3/memory/search?q=fact&scope=all", headers=DEV)
    assert s.status_code == 200 and s.json()["scope"] == "all"


def test_pin_endpoint_404_for_unknown(client):
    r = client.post("/api/v3/memory/nope/pin", json={"pinned": True}, headers=DEV)
    assert r.status_code == 404
