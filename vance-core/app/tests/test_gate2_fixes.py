"""Gate 2 fix wave: regression tests for the Codex review findings.

1 (high): startup sweep must run before the live executors (ordering asserted
   structurally against main.py source, since TestClient never fires startup).
2 (medium): durable store reports degraded honestly after a write failure.
3 (medium): real gateway usage suppresses the duplicate OpenClaw estimate.
"""

from __future__ import annotations

import importlib
import os

import pytest

import app.services.task_store as _task_store_module

_ORIGINAL_STORE = _task_store_module.TASK_STORE


@pytest.fixture(autouse=True)
def _restore_global_store():
    yield
    ts = importlib.import_module("app.services.task_store")
    if ts.TASK_STORE is not _ORIGINAL_STORE:
        try:
            ts.TASK_STORE._close()
        except Exception:  # noqa: BLE001
            pass
        ts.TASK_STORE = _ORIGINAL_STORE
    os.environ.pop("VANCE_TASK_STORE_DB", None)


def _fresh_store(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_TASK_STORE_DB", str(tmp_path / "tasks.db"))
    import app.services.task_store as ts
    importlib.reload(ts)
    return ts


def test_startup_sweeps_before_executors_start():
    """The interrupted-sweep must appear BEFORE the live executor starts in
    the startup hook, or a boot-time fire can be falsely swept."""
    import inspect

    import app.main as main_mod
    src = inspect.getsource(main_mod._startup)
    sweep_at = src.find("mark_interrupted_running")
    exec_at = src.find("LIVE_EXECUTOR.start")
    trig_at = src.find("TRIGGER_ENGINE.start")
    assert sweep_at != -1 and exec_at != -1 and trig_at != -1
    assert sweep_at < exec_at and sweep_at < trig_at


def test_store_reports_degraded_after_write_failure(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    from app.schemas.tasks import BackendTask
    st = ts.TASK_STORE.status()
    assert st["durable"] is True and st["degraded"] is False
    # Kill the underlying connection: the next persist fails, cache continues.
    ts.TASK_STORE._db.close()
    ts.TASK_STORE.create(BackendTask(user_prompt="x", status="running"))
    st2 = ts.TASK_STORE.status()
    assert st2["durable"] is False
    assert st2["degraded"] is True
    assert st2["backend"] == "sqlite"  # opened, then degraded: not "memory"


def test_real_usage_suppresses_openclaw_estimate():
    from app.schemas.tasks import BackendTask
    from app.services import task_engine
    from app.services.openclaw_session import record_real_usage
    from app.services.task_store import TASK_STORE
    t = BackendTask(user_prompt="x", status="running")
    TASK_STORE.create(t)
    assert task_engine._real_usage_recorded(t.id) is False
    record_real_usage(t.id, {"tokens_in": 10, "tokens_out": 5,
                             "cost_usd": 0.0001})
    assert task_engine._real_usage_recorded(t.id) is True
