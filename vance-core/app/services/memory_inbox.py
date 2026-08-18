"""Memory inbox — pending memory writes awaiting user approval.

Vance memory doctrine: memory writes are NEVER persisted automatically
from agent runs. Every memory candidate goes into this inbox first, is
exposed via `/api/v3/memory/pending`, and only takes effect when the user
explicitly approves (`/{id}/approve`). Rejection (`/{id}/reject`) drops
the candidate forever.

This in-memory store is dev/local. Durable persistence is the next layer;
shapes are stable so a SQLite-backed implementation can drop in without
contract changes.
"""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

MemoryStatus = Literal["pending", "approved", "rejected"]


@dataclass
class PendingMemory:
    id: str
    task_id: str | None
    receipt_id: str | None
    user_id: str | None
    content: str
    kind: str = "fact"
    risk_level: str = "low"
    status: MemoryStatus = "pending"
    created_at: float = field(default_factory=time.time)
    decided_at: float | None = None
    decision_reason: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id, "task_id": self.task_id, "receipt_id": self.receipt_id,
            "user_id": self.user_id, "content": self.content, "kind": self.kind,
            "risk_level": self.risk_level, "status": self.status,
            "created_at": self.created_at, "decided_at": self.decided_at,
            "decision_reason": self.decision_reason, "metadata": self.metadata,
        }


class MemoryInbox:
    def __init__(self) -> None:
        self._items: dict[str, PendingMemory] = {}
        self._lock = threading.RLock()

    def stage(self, *, content: str, task_id: str | None = None,
              receipt_id: str | None = None, user_id: str | None = None,
              kind: str = "fact", risk_level: str = "low",
              metadata: dict[str, Any] | None = None) -> PendingMemory:
        item = PendingMemory(
            id=f"mem_{uuid.uuid4().hex[:16]}",
            task_id=task_id, receipt_id=receipt_id, user_id=user_id,
            content=content, kind=kind, risk_level=risk_level,
            metadata=metadata or {},
        )
        with self._lock:
            self._items[item.id] = item
        return item

    def _resolve_receipt_id(self, task_id: str | None) -> str | None:
        """Best-effort: a receipt is keyed by task_id. Return that id IFF a
        receipt actually exists for the task — never asserted, never invented."""
        if not task_id:
            return None
        try:
            from app.services.receipt_builder import build_receipt
            from app.services.receipt_store import RECEIPT_STORE
            rec = build_receipt(task_id) or RECEIPT_STORE.get(task_id)
            return task_id if rec is not None else None
        except Exception:  # noqa: BLE001 — linkage is best-effort, never fatal
            return None

    def stage_from_task(self, *, task_id: str, content: str,
                        user_id: str | None = None, kind: str = "fact",
                        risk_level: str = "low",
                        metadata: dict[str, Any] | None = None) -> PendingMemory:
        """Stage a memory candidate produced BY a task run. Auto-links the
        source `task_id` and best-effort attaches the receipt id (receipts are
        keyed by task_id) at stage time. `origin` is stamped 'task'. Honest: if
        no receipt exists yet, `receipt_id` stays None and is back-filled by
        `attach_receipt()` once the task's receipt is built."""
        meta = {"origin": "task", "auto_linked": True}
        if metadata:
            meta.update(metadata)
        return self.stage(content=content, task_id=task_id,
                          receipt_id=self._resolve_receipt_id(task_id),
                          user_id=user_id, kind=kind, risk_level=risk_level,
                          metadata=meta)

    def attach_receipt(self, task_id: str | None, receipt_id: str | None) -> int:
        """Back-fill `receipt_id` on candidates linked to `task_id` once the
        task's receipt is built. Only fills items that lack a receipt_id —
        never overwrites, never invents. Returns the count updated."""
        if not task_id or not receipt_id:
            return 0
        n = 0
        with self._lock:
            for i in self._items.values():
                if i.task_id == task_id and not i.receipt_id:
                    i.receipt_id = receipt_id
                    n += 1
        return n

    def pending(self, limit: int = 50) -> list[PendingMemory]:
        with self._lock:
            return sorted(
                (i for i in self._items.values() if i.status == "pending"),
                key=lambda i: i.created_at, reverse=True,
            )[:limit]

    def all(self, limit: int = 200) -> list[PendingMemory]:
        with self._lock:
            return sorted(self._items.values(),
                          key=lambda i: i.created_at, reverse=True)[:limit]

    def get(self, item_id: str) -> PendingMemory | None:
        with self._lock:
            return self._items.get(item_id)

    def approve(self, item_id: str, *, reason: str = "") -> PendingMemory | None:
        with self._lock:
            item = self._items.get(item_id)
            if item is None or item.status != "pending":
                return None
            item.status = "approved"
            item.decided_at = time.time()
            item.decision_reason = reason
            return item

    def reject(self, item_id: str, *, reason: str = "") -> PendingMemory | None:
        with self._lock:
            item = self._items.get(item_id)
            if item is None or item.status != "pending":
                return None
            item.status = "rejected"
            item.decided_at = time.time()
            item.decision_reason = reason
            return item

    def status(self) -> dict[str, Any]:
        with self._lock:
            by_status: dict[str, int] = {}
            linked = 0
            for i in self._items.values():
                by_status[i.status] = by_status.get(i.status, 0) + 1
                if i.task_id:
                    linked += 1
            total = len(self._items)
            return {"ok": True, "backend": "memory", "durable": False,
                    "total": total, "by_status": by_status,
                    # Honest source-linkage accounting: how many candidates carry
                    # a source task vs have an unknown origin.
                    "linked_to_source_task": linked,
                    "unknown_source": total - linked}


MEMORY_INBOX = MemoryInbox()
