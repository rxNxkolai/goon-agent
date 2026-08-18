"""In-process pub/sub event hub for SSE fan-out.

One hub instance, two index keys: `request_id` (execution stream §4A) and
`task_id` (task stream §4B). Each publish appends to a bounded ring buffer
(polling fallback, contract §4A `/stream/{rid}/events`, bound 200) and wakes
every live subscriber queue. Pure stdlib asyncio — no broker, no threads.

The hub stores the rich internal Vance event; the SSE endpoints translate
it into whichever contract taxonomy that channel owes the frontend.
"""

from __future__ import annotations

import asyncio
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any

_RING = 200  # contract §4A polling-fallback bound


@dataclass
class HubEvent:
    kind: str  # internal Vance kind (schemas.events.INTERNAL_KINDS)
    request_id: str
    task_id: str | None
    payload: dict[str, Any] = field(default_factory=dict)
    ts: float = field(default_factory=time.time)
    seq: int = 0


class StreamHub:
    def __init__(self) -> None:
        self._subs_by_rid: dict[str, set[asyncio.Queue]] = defaultdict(set)
        self._subs_by_task: dict[str, set[asyncio.Queue]] = defaultdict(set)
        self._buffer: dict[str, deque[HubEvent]] = defaultdict(lambda: deque(maxlen=_RING))
        self._owner: dict[str, str] = {}  # request_id -> owner user_id
        self._rid_for_task: dict[str, str] = {}
        self._seq = 0
        self._lock = asyncio.Lock()
        self.published_total = 0

    # --- ownership (contract §4A) ------------------------------------------
    def register_owner(self, request_id: str, user_id: str, task_id: str | None = None) -> None:
        self._owner[request_id] = user_id
        if task_id:
            self._rid_for_task[task_id] = request_id

    def owner_of(self, request_id: str) -> str | None:
        return self._owner.get(request_id)

    # --- publish -----------------------------------------------------------
    async def publish(
        self,
        kind: str,
        request_id: str,
        payload: dict[str, Any] | None = None,
        task_id: str | None = None,
    ) -> HubEvent:
        async with self._lock:
            self._seq += 1
            ev = HubEvent(
                kind=kind,
                request_id=request_id,
                task_id=task_id,
                payload=payload or {},
                seq=self._seq,
            )
            self._buffer[request_id].append(ev)
            self.published_total += 1
            targets: set[asyncio.Queue] = set(self._subs_by_rid.get(request_id, ()))
            if task_id:
                targets |= set(self._subs_by_task.get(task_id, ()))
        for q in targets:
            # Never block the publisher on a slow consumer.
            try:
                q.put_nowait(ev)
            except asyncio.QueueFull:
                pass
        return ev

    # --- subscribe ---------------------------------------------------------
    def subscribe_request(self, request_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=512)
        self._subs_by_rid[request_id].add(q)
        return q

    def subscribe_task(self, task_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=512)
        self._subs_by_task[task_id].add(q)
        return q

    def unsubscribe_request(self, request_id: str, q: asyncio.Queue) -> None:
        self._subs_by_rid.get(request_id, set()).discard(q)

    def unsubscribe_task(self, task_id: str, q: asyncio.Queue) -> None:
        self._subs_by_task.get(task_id, set()).discard(q)

    # --- polling fallback (contract §4A) -----------------------------------
    def buffered(self, request_id: str) -> list[HubEvent]:
        return list(self._buffer.get(request_id, ()))

    def status(self) -> dict[str, Any]:
        return {
            "ok": True,
            "request_streams": len(self._subs_by_rid),
            "task_streams": len(self._subs_by_task),
            "buffered_request_ids": len(self._buffer),
            "published_total": self.published_total,
        }


HUB = StreamHub()
