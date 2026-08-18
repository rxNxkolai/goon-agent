"""Execution SSE stream — VANCE_CORE_API_CONTRACT §4A.

`GET /stream/{request_id}` is consumed by ghost-desktop's
`useExecutionStream` via EventSource (no auth header possible). The
`request_id` UUID minted by `/chat` is the capability: ownership is
registered in `/chat` and the buffered-events polling fallback is
contract §4A bound (200). Internal hub events are translated to the
15-event ExecutionEvent taxonomy by `streaming/sse.py`.
"""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse

from app.schemas.events import map_internal_to_execution
from app.streaming.hub import HUB
from app.streaming.sse import _to_execution_event, execution_stream

router = APIRouter()

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.get("/stream/{request_id}")
async def stream(request_id: str) -> StreamingResponse:
    return StreamingResponse(
        execution_stream(request_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.get("/stream/{request_id}/events")
async def stream_events(request_id: str) -> JSONResponse:
    """Polling fallback — buffered ExecutionEvents (contract bound 200)."""
    events = [
        {"event_type": map_internal_to_execution(ev.kind),
         **_to_execution_event(ev).model_dump()}
        for ev in HUB.buffered(request_id)
    ]
    return JSONResponse({"request_id": request_id, "events": events})
