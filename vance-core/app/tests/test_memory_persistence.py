"""Durable memory persistence — proves memory SURVIVES A BACKEND RESTART.

The `MemoryStore` writes approved memories to a SQLite file (default
`app/storage/memory.db`) and rebuilds its index purely from that file on
construction. These tests pin that contract: an approved memory written by one
store instance is recalled by a FRESH store instance pointed at the SAME file —
i.e. the data survives the process dying and coming back.

Behaviour is asserted through the EXISTING public interface only
(`add` / `recall` / `recent` / `count` / `pin` / `archive` / `status`). No new
API surface, no schema change, no behaviour change for callers. Each test uses a
unique temp DB path so the real `memory.db` is never touched.
"""

from __future__ import annotations

from app.services.memory_store import MemoryStore


def _restart(db_path) -> MemoryStore:
    """Simulate a backend restart: a brand-new store on the same DB file.

    Nothing is carried over in process memory — the new instance must rebuild
    its entire view from the SQLite file alone.
    """
    return MemoryStore(db_path)


def test_approved_memory_survives_restart(tmp_path):
    """Core proof: store an approved memory, drop the instance, construct a
    fresh one on the same file (restart), and recall returns it."""
    db = tmp_path / "memory.db"

    # ── before "restart": write an approved memory ──────────────────────────
    store = MemoryStore(db)
    mid = store.add(
        "user prefers invoices emailed on the first of the month",
        task_id="task_persist_1",
        receipt_id="task_persist_1",
        source="approved",
        kind="fact",
    )
    assert mid and mid.startswith("mem_")
    assert store.recall("invoices") , "memory must be recallable in the live store"

    # ── the backend dies; a new process starts ─────────────────────────────
    del store
    reborn = _restart(db)

    # ── after "restart": the same approved memory is still recalled ─────────
    hits = reborn.recall("invoices")
    assert len(hits) == 1, "approved memory must survive a backend restart"
    h = hits[0]
    assert "invoices" in h["content"]
    assert h["id"] == mid                                # same row, same id
    assert h["source"]["task_id"] == "task_persist_1"    # source linkage persisted
    assert h["source"]["receipt_id"] == "task_persist_1"
    assert h["source"]["origin"] == "approved"
    assert reborn.count(active_only=True) == 1


def test_durable_status_reported_after_restart(tmp_path):
    """status().durable must be honestly True for the file-backed store, both
    before and after a restart (never overclaims, never underclaims)."""
    db = tmp_path / "memory.db"

    store = MemoryStore(db)
    assert store.status()["durable"] is True
    assert store.status()["backend"] in ("fts5", "like")
    store.add("durable status check", source="approved")

    reborn = _restart(db)
    st = reborn.status()
    assert st["ok"] is True
    assert st["durable"] is True
    assert st["backend"] in ("fts5", "like")
    assert st["total"] >= 1


def test_multiple_approved_memories_survive_restart(tmp_path):
    """Several approved memories all reload; recent() (no query) sees them all
    after a restart, and recall still discriminates by content."""
    db = tmp_path / "memory.db"

    store = MemoryStore(db)
    store.add("the office wifi password rotates every quarter", source="approved")
    store.add("primary contact for billing is Dana", source="approved")
    store.add("deploy window is Tuesday mornings", source="approved")
    assert store.count(active_only=True) == 3

    reborn = _restart(db)
    assert reborn.count(active_only=True) == 3
    assert len(reborn.recent(limit=20)) == 3
    assert reborn.recall("billing")[0]["content"] == "primary contact for billing is Dana"
    assert reborn.recall("deploy")[0]["content"] == "deploy window is Tuesday mornings"


def test_pinned_state_survives_restart(tmp_path):
    """A pinned memory stays pinned across a restart (pinned-bypass invariant is
    persisted, not just an in-memory flag)."""
    db = tmp_path / "memory.db"

    store = MemoryStore(db)
    mid = store.add("CRITICAL: never auto-pay invoices over $500", source="approved")
    assert store.pin(mid, True) is True

    reborn = _restart(db)
    hits = reborn.recall("invoices")
    assert hits and hits[0]["pinned"] is True
    # pinned-bypass survives: still cannot be archived after restart
    assert reborn.archive(mid) is False


def test_archived_state_survives_restart(tmp_path):
    """Archive-not-delete survives a restart: an archived memory is absent from
    default recall but still present (retrievable with include_archived)."""
    db = tmp_path / "memory.db"

    store = MemoryStore(db)
    mid = store.add("temporary note about the staging server", source="approved")
    assert store.archive(mid) is True

    reborn = _restart(db)
    assert reborn.recall("staging") == []                       # archived → hidden
    assert reborn.count(active_only=False) == 1                 # but NOT deleted
    assert reborn.recall("staging", include_archived=True)      # still retrievable


def test_fresh_store_on_missing_file_is_graceful(tmp_path):
    """Graceful start: a store pointed at a not-yet-existing DB file in a
    not-yet-existing directory creates it cleanly and is immediately usable —
    no crash, durable backend, empty recall."""
    db = tmp_path / "nested" / "subdir" / "memory.db"
    assert not db.exists()

    store = MemoryStore(db)
    st = store.status()
    assert st["ok"] is True
    assert st["durable"] is True
    assert store.recall("anything") == []                       # empty, honest
    # and it is genuinely writable + durable from this cold start
    store.add("first ever memory", source="approved")
    assert _restart(db).count(active_only=True) == 1
