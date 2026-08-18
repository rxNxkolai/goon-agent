"""Activity feed tests — record, recent (array), clear, scheduler fold.

Isolated to a temp store via VANCE_ACTIVITY_STORE so the real activity.json is
never touched. Invariants: recent() returns a most-recent-first list; the route
returns a bare JSON array (ghostApi.getActivity expects unknown[]); each item
carries the desktop aliases (timestamp/type/message); scheduler runs fold in.
"""

from __future__ import annotations

import importlib
import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def log(monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-activity-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_ACTIVITY_STORE", tmp)
    from app.services import activity_log as m
    importlib.reload(m)
    yield m.ACTIVITY_LOG
    try:
        os.remove(tmp)
    except OSError:
        pass


def test_record_and_recent(log):
    log.record(kind="task", title="opened Spotify", status="ok", source="vance")
    log.record(kind="draft", title="drafted a reply", status="ok", source="echo")
    items = log.recent(limit=10)
    assert len(items) >= 2
    # most-recent-first
    assert items[0]["title"] == "drafted a reply"
    # desktop aliases are present and honest
    for it in items:
        assert "timestamp" in it and it["timestamp"]
        assert it["type"] == it["kind"]
        assert it["message"]


def test_recent_respects_limit(log):
    for i in range(5):
        log.record(kind="event", title=f"event {i}")
    assert len(log.recent(limit=3)) == 3


def test_clear(log):
    log.record(kind="event", title="something")
    assert log.clear() >= 1
    # After clear, recorded events are gone (derived runs may still appear).
    titles = [i["title"] for i in log.recent(limit=50)]
    assert "something" not in titles


def test_recent_is_a_list(log):
    assert isinstance(log.recent(), list)


def test_folds_scheduler_runs(log, monkeypatch):
    """A recorded scheduler run shows up in the feed via the live fold."""
    sched_tmp = os.path.join(tempfile.gettempdir(),
                             f"vance-act-sched-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_SCHEDULE_STORE", sched_tmp)
    from app.services import scheduler as sm
    importlib.reload(sm)
    t = sm.SCHEDULER.create(name="x", prompt="y", every="daily")
    sm.SCHEDULER.record_run(t.id, status="deferred", executed=False,
                            receipt={"detail": "needs approval"})
    items = log.recent(limit=50)
    assert any(i["kind"] == "scheduled_run" and i["status"] == "deferred"
               for i in items)
    try:
        os.remove(sched_tmp)
    except OSError:
        pass


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_activity_routes(client, monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(), f"vance-activity-routes-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_ACTIVITY_STORE", tmp)
    from app.services import activity_log as m
    importlib.reload(m)
    m.ACTIVITY_LOG.record(kind="task", title="did a thing", status="ok")

    res = client.get("/activity/recent?limit=10", headers=DEV)
    assert res.status_code == 200
    body = res.json()
    assert isinstance(body, list)  # ghostApi.getActivity expects an array

    cleared = client.delete("/activity", headers=DEV)
    assert cleared.status_code == 200
    assert cleared.json()["ok"] is True

    # unauth is rejected
    assert client.get("/activity/recent").status_code in (401, 403)
    try:
        os.remove(tmp)
    except OSError:
        pass
