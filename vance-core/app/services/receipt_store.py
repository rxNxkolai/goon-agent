"""Durable work-receipt persistence (SQLite, local/dev).

Receipts are DERIVED from real task/cost/approval state by `receipt_builder`.
This store snapshots a built receipt to SQLite when a task reaches a terminal
state, so receipts survive a Vance Core restart (the in-memory TaskStore does
not). It does NOT fabricate receipts — it only persists what the builder
produced from real events. The public receipt shape is unchanged; the endpoint
prefers a live rebuild and falls back to this durable snapshot when the
in-memory task is gone.

Schema is intentionally a thin envelope (task_id + created_at + final_status +
full receipt JSON), so the receipt contract can evolve without a migration.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

_DB_PATH = Path(__file__).resolve().parent.parent / "storage" / "receipts.db"


class ReceiptStore:
    def __init__(self, db_path: Path | str = _DB_PATH) -> None:
        self._path = Path(db_path)
        self._lock = threading.RLock()
        self._ok = False
        self._init_error: str | None = None
        self._init_db()

    def _init_db(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            with self._connect() as con:
                con.execute(
                    """CREATE TABLE IF NOT EXISTS receipts (
                        task_id      TEXT PRIMARY KEY,
                        created_at   REAL NOT NULL,
                        updated_at   REAL NOT NULL,
                        final_status TEXT,
                        receipt_json TEXT NOT NULL
                    )"""
                )
                con.commit()
            self._ok = True
        except Exception as exc:  # noqa: BLE001 — degrade, never crash boot
            self._ok = False
            self._init_error = type(exc).__name__

    def _connect(self) -> sqlite3.Connection:
        # check_same_thread=False + our own lock — FastAPI runs handlers across
        # threads; the lock serializes writes.
        con = sqlite3.connect(self._path, timeout=5.0, check_same_thread=False)
        con.execute("PRAGMA journal_mode=WAL")
        return con

    def save(self, receipt: dict[str, Any]) -> bool:
        """Persist (upsert) a built receipt. Returns True on success."""
        if not self._ok:
            return False
        task_id = receipt.get("task_id")
        if not task_id:
            return False
        now = time.time()
        try:
            with self._lock, self._connect() as con:
                con.execute(
                    """INSERT INTO receipts
                         (task_id, created_at, updated_at, final_status, receipt_json)
                       VALUES (?, ?, ?, ?, ?)
                       ON CONFLICT(task_id) DO UPDATE SET
                         updated_at=excluded.updated_at,
                         final_status=excluded.final_status,
                         receipt_json=excluded.receipt_json""",
                    (task_id, receipt.get("created_at", now), now,
                     receipt.get("final_status"), json.dumps(receipt, default=str)),
                )
                con.commit()
            return True
        except Exception:  # noqa: BLE001
            return False

    def get(self, task_id: str) -> dict[str, Any] | None:
        if not self._ok:
            return None
        try:
            with self._lock, self._connect() as con:
                row = con.execute(
                    "SELECT receipt_json FROM receipts WHERE task_id=?",
                    (task_id,)).fetchone()
        except Exception:  # noqa: BLE001
            return None
        if not row:
            return None
        try:
            r = json.loads(row[0])
            r["durable"] = True  # honest: this came from the durable store
            return r
        except Exception:  # noqa: BLE001
            return None

    def count(self) -> int:
        if not self._ok:
            return 0
        try:
            with self._lock, self._connect() as con:
                return int(con.execute("SELECT COUNT(*) FROM receipts").fetchone()[0])
        except Exception:  # noqa: BLE001
            return 0

    def status(self) -> dict[str, Any]:
        return {"ok": self._ok, "durable": self._ok, "backend": "sqlite",
                "path": str(self._path.name), "total": self.count(),
                "init_error": self._init_error}


RECEIPT_STORE = ReceiptStore()
