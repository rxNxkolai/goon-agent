"""Vance task store (Blackbox) — VANCE_CORE_API_CONTRACT §5 shapes.

Durable SQLite store with the exact public API the in-memory store served:
`create/get/list/update/add_log/logs/delete/status` signatures and the
`BackendTask` contract shape are unchanged, so ghost-desktop's task hooks
and every backend consumer work as before. The in-memory dict remains the
authoritative read cache; SQLite (WAL) is a write-through mirror so tasks,
their log rings, and the step journal survive a backend restart.

Additions for the autonomous core: `add_step`/`steps` (per-task step
journal), `mark_interrupted_running` (startup sweep: running tasks from a
dead process become honest `interrupted`), and `status()` now reports
`durable=True` plus the db file name.

Persistence never raises into callers: if the db is locked or unavailable
the store logs and continues cache-only, and `status()` reports
`durable=False` honestly. DB path: env `VANCE_TASK_STORE_DB`, default
`app/storage/tasks.db` (gitignored).
"""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from collections import deque
from typing import Any

from app.schemas.tasks import BackendTask, BackendTaskLog

log = logging.getLogger(__name__)

_LOG_RING = 500

_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS task_logs (
        task_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (task_id, seq)
    )""",
    """CREATE TABLE IF NOT EXISTS task_steps (
        task_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        status TEXT NOT NULL,
        artifact_path TEXT,
        tokens_in INTEGER DEFAULT 0,
        tokens_out INTEGER DEFAULT 0,
        cost_usd REAL DEFAULT 0,
        ts REAL NOT NULL,
        PRIMARY KEY (task_id, idx)
    )""",
)


def _db_path() -> str:
    """Resolve the sqlite file: env override first (tests use tmp files)."""
    env = (os.environ.get("VANCE_TASK_STORE_DB") or "").strip()
    if env:
        return env
    app_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(app_dir, "storage", "tasks.db")


class TaskStore:
    def __init__(self) -> None:
        self._tasks: dict[str, BackendTask] = {}
        self._logs: dict[str, deque[BackendTaskLog]] = {}
        self._steps: dict[str, list[dict[str, Any]]] = {}
        self._lock = threading.RLock()
        self._log_seq = 0
        self._db_file = _db_path()
        self._db: sqlite3.Connection | None = None
        # Write health: flips False on the first persist failure AFTER a
        # successful open, so `durable` can never overclaim (Codex finding).
        self._write_ok = True
        self._open_db()
        self._ensure_loaded()

    # ── sqlite plumbing (never raises into callers) ──────────────────────

    def _open_db(self) -> None:
        try:
            parent = os.path.dirname(self._db_file)
            if parent:
                os.makedirs(parent, exist_ok=True)
            con = sqlite3.connect(
                self._db_file, timeout=5.0, check_same_thread=False
            )
            con.execute("PRAGMA journal_mode=WAL")
            con.execute("PRAGMA synchronous=NORMAL")
            for ddl in _SCHEMA:
                con.execute(ddl)
            con.commit()
            self._db = con
        except Exception as exc:  # noqa: BLE001 — degrade, never crash boot
            self._db = None
            log.warning(
                "task store db unavailable (%s: %s); continuing in-memory only",
                type(exc).__name__, exc,
            )

    def _ensure_loaded(self) -> None:
        """Read every persisted task, log ring, and step into the cache."""
        if self._db is None:
            return
        try:
            with self._lock:
                for task_id, payload in self._db.execute(
                    "SELECT id, payload FROM tasks"
                ).fetchall():
                    try:
                        t = BackendTask.model_validate_json(payload)
                    except Exception:  # noqa: BLE001 — skip unreadable rows
                        continue
                    self._tasks[task_id] = t
                    self._logs[task_id] = deque(maxlen=_LOG_RING)
                    self._steps.setdefault(task_id, [])
                for task_id, seq, payload in self._db.execute(
                    "SELECT task_id, seq, payload FROM task_logs ORDER BY seq"
                ).fetchall():
                    ring = self._logs.get(task_id)
                    if ring is None:
                        continue
                    try:
                        ring.append(BackendTaskLog.model_validate_json(payload))
                    except Exception:  # noqa: BLE001
                        continue
                row = self._db.execute(
                    "SELECT COALESCE(MAX(seq), 0) FROM task_logs"
                ).fetchone()
                self._log_seq = int(row[0]) if row else 0
                for r in self._db.execute(
                    "SELECT task_id, idx, kind, summary, status, artifact_path,"
                    " tokens_in, tokens_out, cost_usd, ts FROM task_steps"
                    " ORDER BY task_id, idx"
                ).fetchall():
                    self._steps.setdefault(r[0], []).append({
                        "task_id": r[0], "idx": int(r[1]), "kind": r[2],
                        "summary": r[3], "status": r[4], "artifact_path": r[5],
                        "tokens_in": int(r[6] or 0), "tokens_out": int(r[7] or 0),
                        "cost_usd": float(r[8] or 0.0), "ts": float(r[9]),
                    })
        except Exception:  # noqa: BLE001
            log.warning("task store load failed; starting with cache only",
                        exc_info=True)

    def _persist_task(self, t: BackendTask) -> None:
        if self._db is None:
            return
        try:
            with self._lock:
                self._db.execute(
                    "INSERT INTO tasks (id, payload, status, updated_at)"
                    " VALUES (?, ?, ?, ?)"
                    " ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,"
                    " status=excluded.status, updated_at=excluded.updated_at",
                    (t.id, t.model_dump_json(exclude={"logs"}), t.status,
                     t.updated_at),
                )
                self._db.commit()
        except Exception:  # noqa: BLE001 — cache stays authoritative
            self._write_ok = False  # status() now reports degraded honestly
            log.warning("task persist failed for %s (cache continues)", t.id,
                        exc_info=True)

    def _persist_log(self, task_id: str, entry: BackendTaskLog) -> None:
        if self._db is None:
            return
        try:
            with self._lock:
                self._db.execute(
                    "INSERT OR REPLACE INTO task_logs (task_id, seq, payload)"
                    " VALUES (?, ?, ?)",
                    (task_id, entry.id, entry.model_dump_json()),
                )
                # Trim to the ring size: keep only the newest _LOG_RING rows.
                self._db.execute(
                    "DELETE FROM task_logs WHERE task_id = ? AND seq <= ("
                    " SELECT seq FROM task_logs WHERE task_id = ?"
                    " ORDER BY seq DESC LIMIT 1 OFFSET ?)",
                    (task_id, task_id, _LOG_RING),
                )
                self._db.commit()
        except Exception:  # noqa: BLE001
            self._write_ok = False  # status() now reports degraded honestly
            log.warning("log persist failed for %s (cache continues)", task_id,
                        exc_info=True)

    def _connection(self) -> sqlite3.Connection | None:
        """Internal-friendly accessor: sibling stores (automation runs,
        account budget ledgers) colocate tables in this db. Serialize writes
        with `TASK_STORE._lock`."""
        return self._db

    def _close(self) -> None:
        """Release the sqlite handle (tests reload the module repeatedly)."""
        with self._lock:
            if self._db is not None:
                try:
                    self._db.close()
                except Exception:  # noqa: BLE001
                    pass
                self._db = None

    # ── public API (byte-compatible with the in-memory store) ───────────

    def create(self, task: BackendTask) -> BackendTask:
        with self._lock:
            self._tasks[task.id] = task
            self._logs[task.id] = deque(maxlen=_LOG_RING)
            self._steps[task.id] = []
            self._persist_task(task)
            if self._db is not None:
                try:
                    self._db.execute(
                        "DELETE FROM task_logs WHERE task_id = ?", (task.id,))
                    self._db.execute(
                        "DELETE FROM task_steps WHERE task_id = ?", (task.id,))
                    self._db.commit()
                except Exception:  # noqa: BLE001
                    log.warning("log/step reset failed for %s", task.id,
                                exc_info=True)
            return task

    def get(self, task_id: str, include_logs: bool = False) -> BackendTask | None:
        with self._lock:
            t = self._tasks.get(task_id)
            if t is None:
                return None
            snap = t.model_copy(deep=True)
            if include_logs:
                snap.logs = list(self._logs.get(task_id, ()))
            return snap

    def list(
        self,
        status_csv: str | None = None,
        limit: int = 50,
        include_active_logs: bool = False,
        active_log_limit: int = 30,
    ) -> list[BackendTask]:
        with self._lock:
            wanted = (
                {s.strip() for s in status_csv.split(",") if s.strip()}
                if status_csv
                else None
            )
            out: list[BackendTask] = []
            for t in sorted(
                self._tasks.values(), key=lambda x: x.created_at, reverse=True
            ):
                if wanted and t.status not in wanted:
                    continue
                snap = t.model_copy(deep=True)
                if include_active_logs and t.status in {"running", "waiting_approval"}:
                    snap.logs = list(self._logs.get(t.id, ()))[-active_log_limit:]
                out.append(snap)
                if len(out) >= limit:
                    break
            return out

    def update(self, task_id: str, **fields: Any) -> BackendTask | None:
        with self._lock:
            t = self._tasks.get(task_id)
            if t is None:
                return None
            for k, v in fields.items():
                if hasattr(t, k):
                    setattr(t, k, v)
            t.revision += 1
            t.updated_at = time.time()
            t.last_event_at = t.updated_at
            self._persist_task(t)
            return t.model_copy(deep=True)

    def add_log(
        self, task_id: str, level: str, message: str, data: dict | None = None
    ) -> BackendTaskLog | None:
        with self._lock:
            ring = self._logs.get(task_id)
            if ring is None:
                return None
            self._log_seq += 1
            entry = BackendTaskLog(
                id=self._log_seq, ts=time.time(), level=level, message=message, data=data
            )
            ring.append(entry)
            self._persist_log(task_id, entry)
            t = self._tasks.get(task_id)
            if t is not None:
                t.last_event_at = entry.ts
                self._persist_task(t)
            return entry

    def logs(self, task_id: str, limit: int = 200) -> list[BackendTaskLog]:
        with self._lock:
            return list(self._logs.get(task_id, ()))[-limit:]

    def add_step(
        self,
        task_id: str,
        *,
        kind: str,
        summary: str,
        status: str = "ok",
        artifact_path: str | None = None,
        tokens_in: int = 0,
        tokens_out: int = 0,
        cost_usd: float = 0.0,
    ) -> dict:
        """Append one journal step (tool call, governor decision, retry) for a
        task. Steps survive restart and feed receipts/timeline later."""
        with self._lock:
            steps = self._steps.setdefault(task_id, [])
            idx = (steps[-1]["idx"] + 1) if steps else 1
            entry: dict[str, Any] = {
                "task_id": task_id,
                "idx": idx,
                "kind": kind,
                "summary": summary,
                "status": status,
                "artifact_path": artifact_path,
                "tokens_in": int(tokens_in),
                "tokens_out": int(tokens_out),
                "cost_usd": float(cost_usd),
                "ts": time.time(),
            }
            steps.append(entry)
            t = self._tasks.get(task_id)
            if t is not None:
                t.last_event_at = entry["ts"]
            if self._db is not None:
                try:
                    self._db.execute(
                        "INSERT OR REPLACE INTO task_steps (task_id, idx, kind,"
                        " summary, status, artifact_path, tokens_in, tokens_out,"
                        " cost_usd, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (task_id, idx, kind, summary, status, artifact_path,
                         entry["tokens_in"], entry["tokens_out"],
                         entry["cost_usd"], entry["ts"]),
                    )
                    self._db.commit()
                except Exception:  # noqa: BLE001
                    log.warning("step persist failed for %s (cache continues)",
                                task_id, exc_info=True)
            return dict(entry)

    def steps(self, task_id: str) -> list[dict]:
        with self._lock:
            return [dict(s) for s in self._steps.get(task_id, ())]

    def mark_interrupted_running(self) -> int:
        """Startup sweep: any task still `running` belonged to a dead process.
        Mark it honest `interrupted` (reason backend_restart). Returns count."""
        with self._lock:
            n = 0
            now = time.time()
            for t in self._tasks.values():
                if t.status != "running":
                    continue
                t.status = "interrupted"
                t.status_reason = "backend_restart"
                t.revision += 1
                t.updated_at = now
                t.last_event_at = now
                self._persist_task(t)
                n += 1
            return n

    def delete(self, task_id: str) -> bool:
        with self._lock:
            self._logs.pop(task_id, None)
            self._steps.pop(task_id, None)
            if self._db is not None:
                try:
                    self._db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
                    self._db.execute(
                        "DELETE FROM task_logs WHERE task_id = ?", (task_id,))
                    self._db.execute(
                        "DELETE FROM task_steps WHERE task_id = ?", (task_id,))
                    self._db.commit()
                except Exception:  # noqa: BLE001
                    log.warning("delete persist failed for %s", task_id,
                                exc_info=True)
            return self._tasks.pop(task_id, None) is not None

    def status(self) -> dict[str, Any]:
        with self._lock:
            by_status: dict[str, int] = {}
            for t in self._tasks.values():
                by_status[t.status] = by_status.get(t.status, 0) + 1
            opened = self._db is not None
            durable = opened and self._write_ok
            return {
                "ok": True,
                "backend": "sqlite" if opened else "memory",
                # Honest: False when the db never opened OR writes started
                # failing after open (cache continues, restart survival does
                # not). `degraded` distinguishes the two.
                "durable": durable,
                "degraded": opened and not self._write_ok,
                "db_path": os.path.basename(self._db_file),
                "total": len(self._tasks),
                "by_status": by_status,
            }


TASK_STORE = TaskStore()
