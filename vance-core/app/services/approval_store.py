"""In-memory pending-approval store + per-approval decision signal.

Each approval carries an asyncio.Event so a paused task coroutine can
await a human decision delivered via an HTTP route (same event loop).
TTL expiry is enforced lazily on read and by the engine's wait timeout.
Durable persistence is deferred (reported honestly in diagnostics).
"""

from __future__ import annotations

import asyncio
import threading
import time
from dataclasses import dataclass, field

from app.schemas.approvals import Approval

DEFAULT_TTL_S = 1800.0  # SAFETY spec: native approval TTL ~30 min


@dataclass
class _Entry:
    approval: Approval
    event: asyncio.Event = field(default_factory=asyncio.Event)
    decision: str | None = None  # "approved" | "denied" | "expired" | "cancelled"
    note: str | None = None


class ApprovalStore:
    def __init__(self, ttl_s: float = DEFAULT_TTL_S) -> None:
        self._by_id: dict[str, _Entry] = {}
        self._lock = threading.RLock()
        self.ttl_s = ttl_s

    def create(self, approval: Approval) -> Approval:
        with self._lock:
            self._by_id[approval.id] = _Entry(approval=approval)
            return approval

    def get(self, approval_id: str) -> Approval | None:
        with self._lock:
            self._expire_due_locked()
            e = self._by_id.get(approval_id)
            return e.approval if e else None

    def _entry(self, approval_id: str) -> _Entry | None:
        return self._by_id.get(approval_id)

    def list_all(self) -> list[Approval]:
        with self._lock:
            self._expire_due_locked()
            return [e.approval for e in self._by_id.values()]

    def list_pending(self) -> list[Approval]:
        return [a for a in self.list_all() if a.status == "pending"]

    def for_task(self, task_id: str) -> list[Approval]:
        return [a for a in self.list_all() if a.task_id == task_id]

    def resolve(self, approval_id: str, decision: str, note: str | None = None,
                edits: dict | None = None) -> Approval | None:
        """decision ∈ approved|denied|cancelled. Wakes the paused task.

        `edits` are applied to the proposed payload ONLY on approve, and
        only for keys in `editable_fields` (see Approval.apply_edits). On
        deny/cancel the edits are dropped — an un-approved edit can never
        reach the task engine. Edits never change the risk class or status.
        """
        with self._lock:
            e = self._by_id.get(approval_id)
            if e is None or e.approval.status != "pending":
                return None
            status = {"approve": "approved", "approved": "approved",
                      "deny": "denied", "denied": "denied",
                      "cancel": "cancelled", "cancelled": "cancelled"}.get(
                          decision, "denied")
            e.approval.status = status  # type: ignore[assignment]
            e.approval.resolved_at = time.time()
            e.approval.decision_note = note
            if status == "approved":
                # Whitelisted edits land on the payload the task engine acts
                # on. Even with no edits, applied_payload mirrors the proposed
                # one so downstream code has a single source of truth.
                e.approval.applied_payload = e.approval.apply_edits(edits)
            e.decision = status
            e.note = note
        e.event.set()
        return e.approval

    async def wait(self, approval_id: str, timeout: float) -> tuple[str, str | None]:
        """Await a decision. On timeout → expire (auto-deny ceiling)."""
        e = self._entry(approval_id)
        if e is None:
            return "expired", "approval not found"
        try:
            await asyncio.wait_for(e.event.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            with self._lock:
                if e.approval.status == "pending":
                    e.approval.status = "expired"
                    e.approval.resolved_at = time.time()
                    e.decision = "expired"
            return "expired", "approval timed out (auto-denied)"
        return e.decision or "denied", e.note

    def _expire_due_locked(self) -> None:
        now = time.time()
        for e in self._by_id.values():
            if (e.approval.status == "pending"
                    and now - e.approval.created_at > self.ttl_s):
                e.approval.status = "expired"
                e.approval.resolved_at = now
                e.decision = "expired"
                e.event.set()

    def status(self) -> dict:
        with self._lock:
            pend = sum(1 for e in self._by_id.values()
                       if e.approval.status == "pending")
            return {"ok": True, "backend": "memory", "durable": False,
                    "total": len(self._by_id), "pending": pend}


APPROVAL_STORE = ApprovalStore()
