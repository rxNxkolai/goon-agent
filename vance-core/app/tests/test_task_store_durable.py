"""Blackbox: durable TaskStore tests (SQLite persistence + step journal).

Each test points VANCE_TASK_STORE_DB at a tmp file and reloads the module so
TASK_STORE rebinds to a fresh instance; a second reload with the same db
simulates a backend restart. The autouse fixture restores the process-wide
original TASK_STORE instance afterwards so the rest of the suite keeps
sharing one store (many modules bind TASK_STORE lazily at call time).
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
        except Exception:  # noqa: BLE001 — best-effort handle release
            pass
        ts.TASK_STORE = _ORIGINAL_STORE
    os.environ.pop("VANCE_TASK_STORE_DB", None)


def _fresh_store(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_TASK_STORE_DB", str(tmp_path / "tasks.db"))
    import app.services.task_store as ts
    importlib.reload(ts)
    return ts


def _mk_task(ts, task_id="t_durable1", status="running"):
    from app.schemas.tasks import BackendTask
    t = BackendTask(id=task_id, status=status, title="hello",
                    user_prompt="hello")
    return ts.TASK_STORE.create(t)


def test_tasks_survive_reload(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    _mk_task(ts, "t_persist", status="succeeded")
    ts.TASK_STORE.add_log("t_persist", "info", "hello log")
    ts2 = _fresh_store(tmp_path, monkeypatch)  # simulates restart (reload + same db)
    got = ts2.TASK_STORE.get("t_persist", include_logs=True)
    assert got is not None and got.status == "succeeded"
    assert got.logs is not None
    assert any(entry.message == "hello log" for entry in got.logs)


def test_running_marked_interrupted_on_restart(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    _mk_task(ts, "t_run", status="running")
    ts2 = _fresh_store(tmp_path, monkeypatch)
    n = ts2.TASK_STORE.mark_interrupted_running()
    assert n == 1
    assert ts2.TASK_STORE.get("t_run").status == "interrupted"
    assert ts2.TASK_STORE.get("t_run").status_reason == "backend_restart"


def test_step_journal_roundtrip(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    _mk_task(ts, "t_steps")
    ts.TASK_STORE.add_step("t_steps", kind="tool", summary="opened app",
                           artifact_path=None, tokens_in=10, tokens_out=5,
                           cost_usd=0.001)
    steps = ts.TASK_STORE.steps("t_steps")
    assert len(steps) == 1 and steps[0]["kind"] == "tool"
    assert steps[0]["summary"] == "opened app"
    assert steps[0]["tokens_in"] == 10 and steps[0]["tokens_out"] == 5
    assert steps[0]["status"] == "ok"


def test_steps_survive_reload(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    _mk_task(ts, "t_steps2")
    ts.TASK_STORE.add_step("t_steps2", kind="governor", summary="scope check")
    ts.TASK_STORE.add_step("t_steps2", kind="retry", summary="second attempt",
                           status="error")
    ts2 = _fresh_store(tmp_path, monkeypatch)
    steps = ts2.TASK_STORE.steps("t_steps2")
    assert [s["kind"] for s in steps] == ["governor", "retry"]
    assert steps[1]["status"] == "error"


def test_status_reports_durable(tmp_path, monkeypatch):
    ts = _fresh_store(tmp_path, monkeypatch)
    assert ts.TASK_STORE.status().get("durable") is True
    assert ts.TASK_STORE.status().get("db_path") == "tasks.db"
