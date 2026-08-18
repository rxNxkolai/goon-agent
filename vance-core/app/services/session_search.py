"""Session transcript recall (Hermes `session_search` pattern, Vance-native).

A lightweight, **zero-LLM** transcript index over Vance task sessions. Each task
records its user prompt and its terminal result/summary as transcript messages
keyed by `session_id` (the task id). Recall is purely lexical (SQLite FTS5, with
a LIKE fallback) — no model is ever called, nothing is fabricated, and the index
only ever holds text the user or Vance already produced.

Three modes (Hermes parity):
  * DISCOVERY — FTS5 query → the top matching messages, each returned inside a
    ±N message window of its own session (so a hit reads in context).
  * SCROLL — an anchored window around a known message (paginate a transcript).
  * BROWSE — the most-recent sessions (no query), newest first, with a preview.

Lineage dedupe: a session may declare a `lineage_id` (e.g. a resumed/continued
task chains to its parent's lineage). DISCOVERY/BROWSE collapse a lineage to its
newest session so a continued conversation is not listed many times.

Recording is always allowed (harmless, local). Privacy: only the user's OWN
prompts and Vance's OWN summaries are stored — never secrets; the transcript DB
is gitignored alongside the other local stores.
"""

from __future__ import annotations

import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

_DB_PATH = Path(__file__).resolve().parent.parent / "storage" / "sessions.db"

_VALID_ROLES = ("user", "assistant", "system", "event")
_MAX_CONTENT = 8000  # bound a single stored message (defensive)


class SessionTranscriptStore:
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
                        "CREATE VIRTUAL TABLE IF NOT EXISTS transcript USING fts5("
                        "content, id UNINDEXED, session_id UNINDEXED, "
                        "lineage_id UNINDEXED, title UNINDEXED, role UNINDEXED, "
                        "seq UNINDEXED, created_at UNINDEXED)")
                    self._backend = "fts5"
                except sqlite3.OperationalError:
                    con.execute(
                        "CREATE TABLE IF NOT EXISTS transcript ("
                        "id TEXT PRIMARY KEY, content TEXT, session_id TEXT, "
                        "lineage_id TEXT, title TEXT, role TEXT, "
                        "seq REAL, created_at REAL)")
                    self._backend = "like"
        except Exception as exc:  # noqa: BLE001 — store degrades, never crashes
            self._init_error = f"{type(exc).__name__}: {exc}"
            self._backend = "unavailable"

    # ── write ────────────────────────────────────────────────────────────────
    def record(self, session_id: str, role: str, content: str, *,
               lineage_id: str | None = None, title: str | None = None,
               seq: float | None = None) -> str | None:
        """Record one transcript message. Returns its id, or None if unavailable
        or the content is empty. Never raises."""
        content = (content or "").strip()[:_MAX_CONTENT]
        session_id = (session_id or "").strip()
        if not content or not session_id or self._backend == "unavailable":
            return None
        role = role if role in _VALID_ROLES else "event"
        mid = f"msg_{uuid.uuid4().hex[:16]}"
        ts = time.time()
        row = (content, mid, session_id, (lineage_id or session_id),
               (title or "")[:200], role, (seq if seq is not None else ts), ts)
        try:
            with self._lock, self._connect() as con:
                con.execute(
                    "INSERT INTO transcript (content, id, session_id, lineage_id, "
                    "title, role, seq, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    row)
            return mid
        except Exception:  # noqa: BLE001
            return None

    # ── internal helpers ─────────────────────────────────────────────────────
    def _session_messages(self, con: sqlite3.Connection,
                          session_id: str) -> list[sqlite3.Row]:
        return con.execute(
            "SELECT content, id, session_id, lineage_id, title, role, seq, "
            "created_at FROM transcript WHERE session_id=? ORDER BY seq ASC",
            (session_id,)).fetchall()

    def _newest_per_lineage(self, sessions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Collapse sessions sharing a lineage_id → keep the newest (by last
        message time). Preserves input order of the survivors."""
        best: dict[str, float] = {}
        for s in sessions:
            lid = s["lineage_id"]
            t = s.get("last_at") or 0.0
            if lid not in best or t > best[lid]:
                best[lid] = t
        seen: set[str] = set()
        out: list[dict[str, Any]] = []
        for s in sessions:
            lid = s["lineage_id"]
            if lid in seen:
                continue
            if (s.get("last_at") or 0.0) == best[lid]:
                out.append(s)
                seen.add(lid)
        return out

    # ── read: DISCOVERY ──────────────────────────────────────────────────────
    def discovery(self, query: str, *, window: int = 2, limit: int = 5,
                  dedupe_lineage: bool = True) -> list[dict[str, Any]]:
        """FTS5 search → top sessions; each carries the matched message(s) plus a
        ±`window` message context window. Zero LLM. Empty when nothing matches."""
        query = (query or "").strip()
        if not query or self._backend == "unavailable":
            return []
        window = max(0, min(window, 25))
        try:
            with self._lock, self._connect() as con:
                if self._backend == "fts5":
                    hits = con.execute(
                        "SELECT content, id, session_id, lineage_id, title, role, "
                        "seq, created_at, rank FROM transcript WHERE transcript "
                        "MATCH ? ORDER BY rank LIMIT ?",
                        (_fts_query(query), max(limit * 4, 20))).fetchall()
                else:
                    hits = con.execute(
                        "SELECT content, id, session_id, lineage_id, title, role, "
                        "seq, created_at, 0 AS rank FROM transcript WHERE content "
                        "LIKE ? ORDER BY created_at DESC LIMIT ?",
                        (f"%{query}%", max(limit * 4, 20))).fetchall()

                # Group hits by session; build a context window per session from
                # the first (best-ranked) hit in that session.
                by_session: dict[str, dict[str, Any]] = {}
                for h in hits:
                    sid = h["session_id"]
                    if sid in by_session:
                        by_session[sid]["match_ids"].append(h["id"])
                        continue
                    msgs = self._session_messages(con, sid)
                    idx = next((i for i, m in enumerate(msgs)
                                if m["id"] == h["id"]), 0)
                    lo, hi = max(0, idx - window), min(len(msgs), idx + window + 1)
                    by_session[sid] = {
                        "session_id": sid,
                        "lineage_id": h["lineage_id"] or sid,
                        "title": h["title"] or "",
                        "match_ids": [h["id"]],
                        "anchor_id": h["id"],
                        "rank": h["rank"],
                        "window": [_public(m) for m in msgs[lo:hi]],
                        "message_count": len(msgs),
                        "last_at": max((m["created_at"] for m in msgs), default=0.0),
                    }
            results = list(by_session.values())
            if dedupe_lineage:
                results = self._newest_per_lineage(results)
            return results[:limit]
        except Exception:  # noqa: BLE001 — recall must never break a caller
            return []

    # ── read: SCROLL ─────────────────────────────────────────────────────────
    def scroll(self, session_id: str, *, anchor_id: str | None = None,
               before: int = 5, after: int = 5) -> dict[str, Any]:
        """Anchored window into one session's transcript. With no anchor, returns
        the tail. Reports whether more messages exist on either side."""
        session_id = (session_id or "").strip()
        if not session_id or self._backend == "unavailable":
            return {"session_id": session_id, "messages": [], "found": False}
        before, after = max(0, min(before, 100)), max(0, min(after, 100))
        try:
            with self._lock, self._connect() as con:
                msgs = self._session_messages(con, session_id)
            if not msgs:
                return {"session_id": session_id, "messages": [], "found": False}
            if anchor_id:
                idx = next((i for i, m in enumerate(msgs)
                            if m["id"] == anchor_id), len(msgs) - 1)
            else:
                idx = len(msgs) - 1
            lo, hi = max(0, idx - before), min(len(msgs), idx + after + 1)
            return {
                "session_id": session_id,
                "lineage_id": msgs[0]["lineage_id"] or session_id,
                "title": msgs[0]["title"] or "",
                "anchor_id": msgs[idx]["id"],
                "messages": [_public(m) for m in msgs[lo:hi]],
                "message_count": len(msgs),
                "has_more_before": lo > 0,
                "has_more_after": hi < len(msgs),
                "found": True,
            }
        except Exception:  # noqa: BLE001
            return {"session_id": session_id, "messages": [], "found": False}

    # ── read: BROWSE ─────────────────────────────────────────────────────────
    def browse(self, *, limit: int = 20,
               dedupe_lineage: bool = True) -> list[dict[str, Any]]:
        """Most-recent sessions (no query), newest first, each with a preview of
        its first user message + last message. Lineage-deduped by default."""
        if self._backend == "unavailable":
            return []
        try:
            with self._lock, self._connect() as con:
                rows = con.execute(
                    "SELECT content, id, session_id, lineage_id, title, role, seq, "
                    "created_at FROM transcript ORDER BY created_at ASC").fetchall()
            sessions: dict[str, dict[str, Any]] = {}
            for r in rows:
                sid = r["session_id"]
                s = sessions.get(sid)
                if s is None:
                    sessions[sid] = {
                        "session_id": sid,
                        "lineage_id": r["lineage_id"] or sid,
                        "title": r["title"] or "",
                        "first_user": (r["content"] if r["role"] == "user" else ""),
                        "last_preview": r["content"],
                        "message_count": 1,
                        "started_at": r["created_at"],
                        "last_at": r["created_at"],
                    }
                else:
                    s["message_count"] += 1
                    s["last_preview"] = r["content"]
                    s["last_at"] = r["created_at"]
                    if not s["first_user"] and r["role"] == "user":
                        s["first_user"] = r["content"]
                    if not s["title"] and r["title"]:
                        s["title"] = r["title"]
            ordered = sorted(sessions.values(), key=lambda s: s["last_at"],
                             reverse=True)
            if dedupe_lineage:
                ordered = self._newest_per_lineage(ordered)
            for s in ordered:
                s["first_user"] = (s["first_user"] or "")[:160]
                s["last_preview"] = (s["last_preview"] or "")[:160]
            return ordered[:limit]
        except Exception:  # noqa: BLE001
            return []

    # ── status ───────────────────────────────────────────────────────────────
    def _counts(self) -> tuple[int, int]:
        try:
            with self._lock, self._connect() as con:
                msgs = con.execute("SELECT COUNT(*) FROM transcript").fetchone()[0]
                sess = con.execute(
                    "SELECT COUNT(DISTINCT session_id) FROM transcript").fetchone()[0]
            return int(msgs), int(sess)
        except Exception:  # noqa: BLE001
            return 0, 0

    def status(self) -> dict[str, Any]:
        msgs, sess = self._counts()
        return {
            "ok": self._backend != "unavailable",
            "backend": self._backend,            # fts5 | like | unavailable
            "messages": msgs,
            "sessions": sess,
            "modes": ["discovery", "scroll", "browse"],
            "zero_llm": True,
            "lineage_dedupe": True,
            "init_error": self._init_error,
        }


def _fts_query(q: str) -> str:
    """Sanitize free text into a safe FTS5 OR-match (avoids syntax errors from
    punctuation/operators in user text)."""
    import re
    terms = re.findall(r"[A-Za-z0-9]+", q)
    return " OR ".join(terms) if terms else q


def _public(r: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": r["id"],
        "session_id": r["session_id"],
        "role": r["role"],
        "content": r["content"],
        "created_at": r["created_at"],
    }


SESSION_TRANSCRIPTS = SessionTranscriptStore()


def record_message(session_id: str, role: str, content: str, *,
                   lineage_id: str | None = None,
                   title: str | None = None) -> str | None:
    """Module-level convenience used by the task engine. Never raises."""
    try:
        return SESSION_TRANSCRIPTS.record(
            session_id, role, content, lineage_id=lineage_id, title=title)
    except Exception:  # noqa: BLE001
        return None


def status() -> dict[str, Any]:
    return SESSION_TRANSCRIPTS.status()
