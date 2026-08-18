"""SSE wire formatting + the two contract stream generators.

Frame format (contract §4): `event: <type>\\ndata: <json>\\n\\n`.
  * Execution stream (§4A): translate internal hub events -> ExecutionEvent
    JSON under the 15-event taxonomy; idle `heartbeat` every 15s; terminal
    `stream_end` with `data: {}`.
  * Task stream (§4B): `task` / `log` / `complete` / `error`.
"""

from __future__ import annotations

import asyncio
import json
import time

from app.schemas.events import ExecutionEvent, map_internal_to_execution
from app.streaming.hub import HUB, HubEvent

HEARTBEAT_S = 15.0
_TERMINAL_KINDS = {"task_completed", "task_failed", "runtime_degraded",
                   "budget_exceeded"}


def frame(event_type: str, data: dict) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data, default=str)}\n\n"


def _to_execution_event(ev: HubEvent) -> ExecutionEvent:
    p = ev.payload
    return ExecutionEvent(
        timestamp=ev.ts,
        event_type=map_internal_to_execution(ev.kind),
        request_id=ev.request_id,
        user_id=p.get("user_id"),
        workflow_id=ev.task_id,
        step_id=p.get("step_id"),
        tool_name=p.get("tool_name"),
        summary=p.get("summary", ""),
        status=p.get("status"),
        risk=p.get("risk"),
        retry_count=int(p.get("retry_count", 0) or 0),
        screenshot_url=p.get("screenshot_url"),
        current_url=p.get("current_url"),
        page_title=p.get("page_title"),
        step_index=int(p.get("step_index", 0) or 0),
        total_steps=int(p.get("total_steps", 0) or 0),
        metadata=p.get("metadata", {}) or {},
    )


async def execution_stream(request_id: str):
    """Contract §4A generator for `GET /stream/{request_id}`."""
    q = HUB.subscribe_request(request_id)
    try:
        # Replay anything already buffered (late EventSource subscribers).
        # If the task already finished, the replay itself must terminate
        # the stream — otherwise a post-completion connect hangs to timeout.
        for ev in HUB.buffered(request_id):
            yield frame(map_internal_to_execution(ev.kind), _to_execution_event(ev).model_dump())
            if ev.kind in _TERMINAL_KINDS:
                yield frame("stream_end", {})
                return
        while True:
            try:
                ev = await asyncio.wait_for(q.get(), timeout=HEARTBEAT_S)
            except asyncio.TimeoutError:
                yield frame("heartbeat", {"ts": _now()})
                continue
            yield frame(map_internal_to_execution(ev.kind), _to_execution_event(ev).model_dump())
            if ev.kind in _TERMINAL_KINDS:
                yield frame("stream_end", {})
                return
    finally:
        HUB.unsubscribe_request(request_id, q)


async def task_stream(task_id: str, snapshot_fn):
    """Contract §4B generator for `GET /api/v3/tasks/{task_id}/stream`."""
    q = HUB.subscribe_task(task_id)
    try:
        snap = snapshot_fn()
        if snap is not None:
            yield frame("task", snap)
        while True:
            try:
                ev = await asyncio.wait_for(q.get(), timeout=HEARTBEAT_S)
            except asyncio.TimeoutError:
                yield frame("log", {"id": None, "ts": _now(), "level": "debug",
                                     "message": "heartbeat", "data": {}})
                continue
            if ev.kind == "tool_log":
                yield frame("log", {
                    "id": None, "ts": ev.ts, "level": ev.payload.get("level", "info"),
                    "message": ev.payload.get("summary", ""), "data": ev.payload,
                })
            else:
                snap = snapshot_fn()
                if snap is not None:
                    yield frame("task", snap)
            if ev.kind in _TERMINAL_KINDS:
                status = "succeeded" if ev.kind == "task_completed" else "failed"
                yield frame("complete", {"status": status})
                return
    finally:
        HUB.unsubscribe_task(task_id, q)


def _now() -> float:
    return time.time()
