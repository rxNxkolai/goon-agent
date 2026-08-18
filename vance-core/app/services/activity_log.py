"""Activity feed, a single visible "what Vance did" stream.

An in-memory ring buffer (with light JSON persistence) of recorded events,
folded together at read-time with scheduler runs and trigger runs so the UI
shows one honest timeline. No fabricated entries: every item reflects a real
recorded event or a real scheduler/trigger run.

Item shape (matches the desktop's ActivityEntry where possible, with extra
honest fields the UI can ignore):
  {id, ts, kind, title, status, detail, source}

We also emit ``timestamp`` (ISO) , ``type`` and ``message`` aliases so the
ghost-desktop ``useActivityFeed`` hook (which reads timestamp/type/message)
renders these items without a translation layer. ``ghostApi.getActivity``
expects a plain JSON array; the route returns exactly that.

Persistence: a small JSON file (VANCE_ACTIVITY_STORE, default
app/storage/activity.json) so dev activity survives a restart. Best-effort:
folded scheduler/trigger runs are derived live and are never persisted here.
No secrets are stored (details carry status + names only, never prompt text).
"""

from __future__ import annotations

import json
import os
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from threading import Lock
from typing import Any

_RING_MAX = 200


def _store_path() -> str:
    env = os.environ.get("VANCE_ACTIVITY_STORE", "").strip()
    if env:
        return env
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # app/
    return os.path.join(here, "storage", "activity.json")


def _iso(ts: float) -> str:
    try:
        return datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OSError):
        return datetime.now(tz=timezone.utc).isoformat()


def _item(*, id: str, ts: float, kind: str, title: str, status: str,
          detail: str, source: str) -> dict[str, Any]:
    """One feed item, with desktop-friendly aliases (timestamp/type/message)."""
    return {
        "id": id,
        "ts": ts,
        "kind": kind,
        "title": title,
        "status": status,
        "detail": detail,
        "source": source,
        # Aliases the ghost-desktop useActivityFeed hook reads directly.
        "timestamp": _iso(ts),
        "type": kind,
        "message": title if not detail else f"{title}: {detail}",
    }


class ActivityLog:
    """In-memory ring of recorded events + read-time fold of runs."""

    def __init__(self) -> None:
        self._ring: deque[dict[str, Any]] = deque(maxlen=_RING_MAX)
        self._lock = Lock()
        self._loaded = False
        self._seq = 0  # monotonic record counter; breaks equal-ts ordering ties

    # --- persistence ----------------------------------------------------
    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        path = _store_path()
        try:
            if os.path.exists(path):
                with open(path, encoding="utf-8") as fh:
                    for raw in json.load(fh):
                        if isinstance(raw, dict) and "id" in raw:
                            self._ring.append(raw)
        except Exception:  # noqa: BLE001, best-effort dev persistence
            pass
        # Continue the monotonic sequence past any persisted items so a reload
        # never reuses an ordering key (ties keep breaking newest-first).
        self._seq = max((int(it.get("_seq", 0) or 0) for it in self._ring), default=0)
        self._loaded = True

    def _persist(self) -> None:
        path = _store_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump(list(self._ring), fh, indent=2)
        except Exception:  # noqa: BLE001
            pass  # best-effort; dev persistence only

    # --- record ---------------------------------------------------------
    def record(self, *, kind: str, title: str, status: str = "ok",
               detail: str = "", source: str = "vance") -> dict[str, Any]:
        """Record one real event. Returns the stored item."""
        item = _item(
            id=f"act_{uuid.uuid4().hex[:12]}", ts=time.time(),
            kind=str(kind or "event"), title=str(title or "").strip() or "(untitled)",
            status=str(status or "ok"), detail=str(detail or ""),
            source=str(source or "vance"),
        )
        with self._lock:
            self._ensure_loaded()
            self._seq += 1
            item["_seq"] = self._seq
            self._ring.append(item)
            self._persist()
        return item

    def clear(self) -> int:
        """Clear recorded events (does not affect derived scheduler/trigger
        runs, which are computed live). Returns how many were cleared."""
        with self._lock:
            self._ensure_loaded()
            n = len(self._ring)
            self._ring.clear()
            self._persist()
        return n

    # --- read (folds in scheduler + trigger runs) -----------------------
    def recent(self, limit: int = 50) -> list[dict[str, Any]]:
        """Most-recent-first feed: recorded events + scheduler runs + trigger
        runs, merged and sorted by ts. Everything reflects a real event."""
        limit = max(1, min(int(limit or 50), _RING_MAX))
        with self._lock:
            self._ensure_loaded()
            items: list[dict[str, Any]] = list(self._ring)
        items.extend(self._scheduler_runs())
        items.extend(self._trigger_runs())
        # Sort newest-first. Tie-break on the monotonic record sequence so two
        # events sharing one coarse wall-clock tick (Windows time.time() can be
        # ~16ms granular) still order most-recent-first, not insertion order.
        # Folded scheduler/trigger runs carry no _seq and fall back to 0.
        items.sort(key=lambda x: (float(x.get("ts", 0.0)), int(x.get("_seq", 0) or 0)),
                   reverse=True)
        # Strip internal ordering keys from the public feed items.
        return [{k: v for k, v in it.items() if not k.startswith("_")}
                for it in items[:limit]]

    @staticmethod
    def _scheduler_runs() -> list[dict[str, Any]]:
        """Fold recent scheduler runs into feed items. Degrades to [] if the
        scheduler is unavailable."""
        out: list[dict[str, Any]] = []
        try:
            from app.services.scheduler import SCHEDULER
            for r in SCHEDULER.runs(limit=50):
                status = str(r.get("status", ""))
                sid = str(r.get("schedule_id", ""))
                detail = str(r.get("detail", "") or "")
                out.append(_item(
                    id=f"sched_run_{sid}_{int(float(r.get('ts', 0.0)))}",
                    ts=float(r.get("ts", 0.0)),
                    kind="scheduled_run",
                    title=f"Scheduled task {sid}",
                    status=status,
                    detail=detail,
                    source="scheduler",
                ))
        except Exception:  # noqa: BLE001, fold is best-effort
            return out
        return out

    @staticmethod
    def _trigger_runs() -> list[dict[str, Any]]:
        """Fold recent trigger runs into feed items, if the triggers layer is
        wired. Degrades to [] otherwise (the layer may not exist yet)."""
        out: list[dict[str, Any]] = []
        try:
            from app.services import triggers as _t  # type: ignore
        except Exception:  # noqa: BLE001, module may not exist this sprint
            return out
        store = None
        for name in ("TRIGGERS", "TRIGGER_STORE", "STORE"):
            store = getattr(_t, name, None)
            if store is not None:
                break
        if store is None:
            return out
        try:
            runs = store.runs(limit=50)
        except Exception:  # noqa: BLE001
            return out
        for r in (runs or []):
            if not isinstance(r, dict):
                continue
            out.append(_item(
                id=f"trig_run_{r.get('trigger_id', '')}_{int(float(r.get('ts', 0.0)))}",
                ts=float(r.get("ts", 0.0)),
                kind="trigger_run",
                title=f"Trigger {r.get('trigger_id', '')}",
                status=str(r.get("status", "")),
                detail=str(r.get("detail", "") or ""),
                source="triggers",
            ))
        return out

    def status(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_loaded()
            recorded = len(self._ring)
        return {
            "ok": True,
            "recorded": recorded,
            "ring_max": _RING_MAX,
            "store": os.path.basename(_store_path()),
            "folds": ["scheduler_runs", "trigger_runs"],
            "note": "single honest stream; every item is a real recorded event "
                    "or a real scheduler/trigger run",
        }


ACTIVITY_LOG = ActivityLog()
