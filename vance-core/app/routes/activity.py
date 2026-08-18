"""Activity feed routes, one visible "what Vance did" stream (JWT).

GET    /activity/recent?limit=50   most-recent-first feed as a JSON ARRAY
DELETE /activity                   clear recorded events

The desktop ``ghostApi.getActivity`` expects an array (``unknown[]``) from
/activity/recent, and the ``useActivityFeed`` hook reads timestamp/type/message
on each item, so the route returns a bare list (not a wrapper object). Clearing
removes recorded events; scheduler/trigger runs are derived live and are not
stored here, so they reappear if they are still in those ledgers.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.auth import Principal, require_principal
from app.services import activity_log as _activity_log

router = APIRouter(prefix="/activity")


def _log():
    """Resolve the current ActivityLog singleton at call-time so a test that
    reloads the module (to bind a temp store) is honored by the route."""
    return _activity_log.ACTIVITY_LOG


@router.get("/recent")
async def recent_activity(limit: int = 50,
                          _p: Principal = Depends(require_principal)) -> list[dict]:
    return _log().recent(limit=limit)


@router.delete("")
async def clear_activity(_p: Principal = Depends(require_principal)) -> dict:
    cleared = _log().clear()
    return {"ok": True, "cleared": cleared}
