"""Streaming hub + SSE frame format (contract §4)."""

from __future__ import annotations

import json

import pytest

from app.schemas.events import map_internal_to_execution
from app.streaming import sse
from app.streaming.hub import StreamHub
from app.streaming.sse import frame


def test_frame_format():
    f = frame("step_started", {"a": 1})
    assert f.startswith("event: step_started\n")
    assert "data: " in f
    assert f.endswith("\n\n")
    body = f.split("data: ", 1)[1].strip()
    assert json.loads(body) == {"a": 1}


def test_internal_to_execution_mapping():
    assert map_internal_to_execution("tool_started") == "step_started"
    assert map_internal_to_execution("task_completed") == "workflow_completed"
    assert map_internal_to_execution("runtime_degraded") == "workflow_failed"
    assert map_internal_to_execution("unknown_kind") == "agent_reasoning"


@pytest.mark.asyncio
async def test_hub_publish_subscribe_and_buffer():
    hub = StreamHub()
    hub.register_owner("rid1", "u1", task_id="t1")
    q = hub.subscribe_request("rid1")
    await hub.publish("tool_started", "rid1", {"summary": "go"}, task_id="t1")
    ev = await q.get()
    assert ev.kind == "tool_started"
    assert ev.payload["summary"] == "go"
    assert hub.owner_of("rid1") == "u1"
    assert len(hub.buffered("rid1")) == 1
    assert hub.status()["published_total"] == 1


@pytest.mark.asyncio
async def test_execution_stream_emits_and_terminates():
    from app.streaming.hub import HUB

    rid = "rid-stream-1"
    gen = sse.execution_stream(rid)

    # Prime: publish a terminal event then drain the generator.
    await HUB.publish("task_created", rid, {"summary": "created"}, task_id="tk")
    await HUB.publish("task_completed", rid, {"summary": "done"}, task_id="tk")

    seen = []
    for _ in range(5):
        chunk = await gen.__anext__()
        seen.append(chunk)
        if "stream_end" in chunk:
            break
    joined = "".join(seen)
    assert "event: workflow_started" in joined
    assert "event: workflow_completed" in joined
    assert "event: stream_end" in joined
