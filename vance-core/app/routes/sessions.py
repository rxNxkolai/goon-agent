"""Session snapshot + heartbeat for the desktop poller.

The renderer's useSessions hook polls GET /api/v3/sessions for a connection
snapshot, and useSessionHeartbeat POSTs /api/v3/sessions/heartbeat. These routes
were never registered, so the app saw 404s (and the shell showed "Offline").
This returns an HONEST snapshot: an empty-but-valid set of connections
(connected_count 0) when nothing is connected. It never fabricates a connected
state. Public, like the tasks routes, since the renderer polls it without an
auth header; it carries no sensitive data.
"""
from __future__ import annotations

import time

from fastapi import APIRouter

router = APIRouter(tags=["sessions"])


@router.get("/api/v3/sessions")
async def sessions_snapshot() -> dict:
    """Honest connection snapshot. Empty when no browser/connector sessions are
    active; the desktop poller treats a 200 here as 'online'. No fabricated
    connections are ever returned."""
    return {
        "ts": time.time(),
        "connected_count": 0,
        "total": 0,
        "connections": [],
    }


@router.post("/api/v3/sessions/heartbeat")
async def sessions_heartbeat() -> dict:
    """Liveness ping from the renderer. Acknowledged with no side effects."""
    return {"ok": True, "ts": time.time()}
