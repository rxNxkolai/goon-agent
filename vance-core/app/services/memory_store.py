"""Growing memory v1 — Vance-native durable recall (Hermes Curator patterns).

Adapts Hermes Curator *patterns* (NOT vendored): archive-not-delete, pinned
bypass, source linkage, recall transparency. Approved memory candidates are
indexed here (SQLite FTS5); `recall_at_task_start()` retrieves relevant memories
at the start of a task — but ONLY when `VANCE_MEMORY_RECALL_ENABLED` is set, so
with the flag off there is NO behavior change and recall returns empty honestly.

Curator invariants:
  * archive-not-delete: superseded memories are marked `archived`, never dropped.
  * pinned-bypass: `pinned` memories are always recallable and never archived.
  * source linkage: each memory carries its `task_id` / `receipt_id` when known.
  * recall transparency: recall returns the match + source + a relevance rank.

Storage (indexing) is always allowed (harmless, local); only RECALL is flag-
gated. FTS5 is used when available, else a LIKE fallback; backend is reported.
"""

from __future__ import annotations

import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

_DB_PATH = Path(__file__).resolve().parent.parent / "storage" / "memory.db"


def recall_enabled() -> bool:
    from app.config import _truthy
    return _truthy("VANCE_MEMORY_RECALL_ENABLED")


class MemoryStore:
    def __init__(self, db_path: Path | str = _DB_PATH) -> None:
        self._path = Path(db_path)
        self._lock = threading.RLock()
        self._backend = "unavailable"
        self._init_error: str | None = None
        self._init()

    def _connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(self._path, timeout=5.0, check_same_thread=False)
        con.row_factory = sqlite3.Row
        return con

    def _init(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            with self._lock, self._connect() as con:
                try:
                    con.execute(
                        "CREATE VIRTUAL TABLE IF NOT EXISTS memory USING fts5("
                        "content, id UNINDEXED, task_id UNINDEXED, "
                        "receipt_id UNINDEXED, source UNINDEXED, kind UNINDEXED, "
                        "pinned UNINDEXED, status UNINDEXED, created_at UNINDEXED)")
                    self._backend = "fts5"
                except sqlite3.OperationalError:
                    con.execute(
                        "CREATE TABLE IF NOT EXISTS memory ("
                        "id TEXT PRIMARY KEY, content TEXT, task_id TEXT, "
                        "receipt_id TEXT, source TEXT, kind TEXT, "
                        "pinned INTEGER, status TEXT, created_at REAL)")
                    self._backend = "like"
        except Exception as exc:  # noqa: BLE001 — store degrades, never crashes
            self._init_error = f"{type(exc).__name__}: {exc}"
            self._backend = "unavailable"

    # ── write ────────────────────────────────────────────────────────────────
    def add(self, content: str, *, task_id: str | None = None,
            receipt_id: str | None = None, source: str = "approved",
            kind: str = "fact", pinned: bool = False) -> str | None:
        """Index a memory. Returns its id, or None if the store is unavailable."""
        content = (content or "").strip()
        if not content or self._backend == "unavailable":
            return None
        mid = f"mem_{uuid.uuid4().hex[:16]}"
        row = (content, mid, task_id or "", receipt_id or "", source, kind,
               1 if pinned else 0, "active", time.time())
        try:
            with self._lock, self._connect() as con:
                con.execute(
                    "INSERT INTO memory (content, id, task_id, receipt_id, "
                    "source, kind, pinned, status, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
            return mid
        except Exception:  # noqa: BLE001
            return None

    def archive(self, mem_id: str) -> bool:
        """Archive-not-delete. Pinned memories are NEVER archived."""
        if self._backend == "unavailable":
            return False
        try:
            with self._lock, self._connect() as con:
                cur = con.execute(
                    "UPDATE memory SET status='archived' WHERE id=? AND pinned=0",
                    (mem_id,))
                return cur.rowcount > 0
        except Exception:  # noqa: BLE001
            return False

    # ── read ─────────────────────────────────────────────────────────────────
    def recall(self, query: str, *, limit: int = 5,
               include_archived: bool = False) -> list[dict[str, Any]]:
        """Relevance-ranked recall. Pinned memories bypass archival. Returns
        match + source + rank (transparency). Empty when the store is empty."""
        query = (query or "").strip()
        if not query or self._backend == "unavailable":
            return []
        try:
            with self._lock, self._connect() as con:
                if self._backend == "fts5":
                    sql = ("SELECT content, id, task_id, receipt_id, source, kind, "
                           "pinned, status, created_at, rank FROM memory "
                           "WHERE memory MATCH ? ")
                    if not include_archived:
                        sql += "AND (status='active' OR pinned=1) "
                    sql += "ORDER BY rank LIMIT ?"
                    rows = con.execute(sql, (_fts_query(query), limit)).fetchall()
                else:
                    sql = ("SELECT content, id, task_id, receipt_id, source, kind, "
                           "pinned, status, created_at, 0 AS rank FROM memory "
                           "WHERE content LIKE ? ")
                    if not include_archived:
                        sql += "AND (status='active' OR pinned=1) "
                    sql += "ORDER BY pinned DESC, created_at DESC LIMIT ?"
                    rows = con.execute(sql, (f"%{query}%", limit)).fetchall()
            return [_public(r) for r in rows]
        except Exception:  # noqa: BLE001 — recall must never break a task
            return []

    def recall_at_task_start(self, message: str, *,
                             limit: int = 5) -> dict[str, Any]:
        """Flag-gated recall hook. With the flag OFF returns an honest empty
        result and does NOT touch the store — zero behavior change."""
        if not recall_enabled():
            return {"enabled": False, "recalled": [], "count": 0,
                    "reason": "recall_disabled"}
        hits = self.recall(message, limit=limit)
        return {"enabled": True, "recalled": hits, "count": len(hits),
                "backend": self._backend}

    def search(self, query: str, *, scope: str = "active",
               limit: int = 10) -> list[dict[str, Any]]:
        """Scoped search: scope ∈ active | archived | all. Unlike recall (which
        is recall-gated and active-only), search is a direct query surface for
        the 'what Vance learned' UI."""
        query = (query or "").strip()
        if not query or self._backend == "unavailable":
            return []
        clause = {"active": "AND (status='active' OR pinned=1) ",
                  "archived": "AND status='archived' ",
                  "all": ""}.get(scope, "AND (status='active' OR pinned=1) ")
        try:
            with self._lock, self._connect() as con:
                if self._backend == "fts5":
                    sql = ("SELECT content, id, task_id, receipt_id, source, kind, "
                           "pinned, status, created_at, rank FROM memory "
                           "WHERE memory MATCH ? " + clause + "ORDER BY rank LIMIT ?")
                    rows = con.execute(sql, (_fts_query(query), limit)).fetchall()
                else:
                    sql = ("SELECT content, id, task_id, receipt_id, source, kind, "
                           "pinned, status, created_at, 0 AS rank FROM memory "
                           "WHERE content LIKE ? " + clause
                           + "ORDER BY pinned DESC, created_at DESC LIMIT ?")
                    rows = con.execute(sql, (f"%{query}%", limit)).fetchall()
            return [_public(r) for r in rows]
        except Exception:  # noqa: BLE001
            return []

    def recent(self, *, scope: str = "active", limit: int = 20) -> list[dict[str, Any]]:
        """Most-recent memories by scope (no query) — the 'what Vance learned'
        list. Pinned first, then newest."""
        if self._backend == "unavailable":
            return []
        clause = {"active": "WHERE status='active' OR pinned=1",
                  "archived": "WHERE status='archived'",
                  "all": ""}.get(scope, "WHERE status='active' OR pinned=1")
        try:
            with self._lock, self._connect() as con:
                rows = con.execute(
                    "SELECT content, id, task_id, receipt_id, source, kind, pinned, "
                    "status, created_at, 0 AS rank FROM memory " + clause
                    + " ORDER BY pinned DESC, created_at DESC LIMIT ?",
                    (limit,)).fetchall()
            return [_public(r) for r in rows]
        except Exception:  # noqa: BLE001
            return []

    # ── curator (self-prune; archive-not-delete; pinned-bypass) ─────────────
    def sweep(self, *, archive_after_days: float = 90.0,
              dedupe: bool = True) -> dict[str, Any]:
        """VanceCurator sweep (Hermes-pattern, Vance-native). Archives (never
        deletes) stale active memories and de-duplicates exact-content copies
        (keeping the newest). PINNED memories are never touched. Idempotent."""
        if self._backend == "unavailable":
            return {"ok": False, "reason": "store_unavailable"}
        now = time.time()
        archived = deduped = pinned_skipped = 0
        try:
            with self._lock, self._connect() as con:
                rows = con.execute(
                    "SELECT id, content, created_at, pinned FROM memory "
                    "WHERE status='active'").fetchall()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "reason": type(exc).__name__}
        # exact-content dedup — keep the newest active copy, archive the rest.
        if dedupe:
            groups: dict[str, list] = {}
            for r in rows:
                groups.setdefault(r["content"], []).append(r)
            for copies in groups.values():
                if len(copies) < 2:
                    continue
                copies.sort(key=lambda r: r["created_at"] or 0, reverse=True)
                for r in copies[1:]:
                    if r["pinned"]:
                        pinned_skipped += 1
                        continue
                    if self.archive(r["id"]):
                        deduped += 1
        # stale archive — active + older than threshold + not pinned.
        cutoff = now - archive_after_days * 86400.0
        for r in rows:
            if r["pinned"]:
                continue
            if (r["created_at"] or now) < cutoff and self.archive(r["id"]):
                archived += 1
        return {"ok": True, "scanned": len(rows), "deduped": deduped,
                "archived": archived, "pinned_skipped": pinned_skipped,
                "archive_after_days": archive_after_days}

    def pin(self, mem_id: str, pinned: bool = True) -> bool:
        """Pin/unpin a memory (pinned bypasses archival + curator sweeps)."""
        if self._backend == "unavailable":
            return False
        try:
            with self._lock, self._connect() as con:
                cur = con.execute("UPDATE memory SET pinned=? WHERE id=?",
                                  (1 if pinned else 0, mem_id))
                return cur.rowcount > 0
        except Exception:  # noqa: BLE001
            return False

    # ── status ─────────────────────────────────────────────────────────────
    def count(self, *, active_only: bool = True) -> int:
        if self._backend == "unavailable":
            return 0
        try:
            with self._lock, self._connect() as con:
                if active_only:
                    return con.execute(
                        "SELECT COUNT(*) FROM memory WHERE status='active' OR pinned=1"
                    ).fetchone()[0]
                return con.execute("SELECT COUNT(*) FROM memory").fetchone()[0]
        except Exception:  # noqa: BLE001
            return 0

    def status(self) -> dict[str, Any]:
        return {
            "ok": self._backend != "unavailable",
            "backend": self._backend,            # fts5 | like | unavailable
            "durable": self._backend != "unavailable",
            "recall_enabled": recall_enabled(),  # flag — recall is OFF by default
            "count": self.count(active_only=True),
            "total": self.count(active_only=False),
            "archived": max(0, self.count(active_only=False) - self.count(active_only=True)),
            "curator": "on-demand (POST /api/v3/memory/curate)",
            "init_error": self._init_error,
            "patterns": ["archive-not-delete", "pinned-bypass", "source-linkage",
                         "recall-transparency", "self-prune-dedup"],
        }


def _fts_query(q: str) -> str:
    """Sanitize a free-text query into a safe FTS5 OR-match (avoids syntax errors
    from punctuation/operators in user text)."""
    import re
    terms = re.findall(r"[A-Za-z0-9]+", q)
    return " OR ".join(terms) if terms else q


def _public(r: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": r["id"], "content": r["content"],
        "source": {"task_id": r["task_id"] or None,
                   "receipt_id": r["receipt_id"] or None,
                   "origin": r["source"]},
        "kind": r["kind"], "pinned": bool(r["pinned"]), "status": r["status"],
        "created_at": r["created_at"], "rank": r["rank"],
    }


MEMORY_STORE = MemoryStore()
