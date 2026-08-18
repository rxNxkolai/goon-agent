"""T5: bounded retries + REAL re-dispatch on the retry/resume routes.

The retry route must create a fresh engine run with lineage (never a status
flip that goes nowhere); resume re-dispatches interrupted tasks only; the
local-model call inside _local_general_answer retries once, then degrades
honestly. The OpenClaw agent loop is deliberately never auto-retried.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas.tasks import BackendTask
from app.services import task_engine
from app.services.task_store import TASK_STORE

client = TestClient(app)


def _mk(status: str, prompt: str = "summarize my notes") -> BackendTask:
    t = BackendTask(user_prompt=prompt, status=status, title=prompt[:40],
                    metadata_json={"project_id": "personal"})
    TASK_STORE.create(t)
    return t


# --- retry route -------------------------------------------------------------


def test_retry_failed_task_redispatches(monkeypatch):
    calls: list[tuple] = []
    monkeypatch.setattr("app.routes.tasks.spawn_task",
                        lambda *a, **k: calls.append(a))
    old = _mk("failed")
    r = client.post(f"/api/v3/tasks/{old.id}/retry")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True and body["retry_of"] == old.id
    new_id = body["task"]["id"]
    assert new_id != old.id
    assert len(calls) == 1 and calls[0][0] == new_id
    new = TASK_STORE.get(new_id)
    assert new is not None
    assert new.metadata_json.get("retry_of") == old.id
    assert new.status_reason == f"retry_of:{old.id}"
    # The old task stays terminal and honest.
    assert TASK_STORE.get(old.id).status == "failed"


def test_retry_running_task_conflicts(monkeypatch):
    monkeypatch.setattr("app.routes.tasks.spawn_task", lambda *a, **k: None)
    old = _mk("running")
    r = client.post(f"/api/v3/tasks/{old.id}/retry")
    assert r.status_code == 409


def test_retry_unknown_404():
    assert client.post("/api/v3/tasks/nope/retry").status_code == 404


# --- resume route ------------------------------------------------------------


def test_resume_interrupted_redispatches(monkeypatch):
    calls: list[tuple] = []
    monkeypatch.setattr("app.routes.tasks.spawn_task",
                        lambda *a, **k: calls.append(a))
    old = _mk("interrupted")
    r = client.post(f"/api/v3/tasks/{old.id}/resume")
    assert r.status_code == 200
    body = r.json()
    assert body["resume_of"] == old.id
    assert len(calls) == 1
    assert TASK_STORE.get(body["task"]["id"]).status_reason == f"resume_of:{old.id}"


def test_resume_failed_conflicts(monkeypatch):
    monkeypatch.setattr("app.routes.tasks.spawn_task", lambda *a, **k: None)
    old = _mk("failed")
    assert client.post(f"/api/v3/tasks/{old.id}/resume").status_code == 409


def test_resume_paused_still_flips(monkeypatch):
    monkeypatch.setattr("app.routes.tasks.spawn_task", lambda *a, **k: None)
    old = _mk("paused")
    r = client.post(f"/api/v3/tasks/{old.id}/resume")
    assert r.status_code == 200
    assert TASK_STORE.get(old.id).status == "running"


# --- local-model bounded retry ----------------------------------------------


@pytest.mark.asyncio
async def test_local_answer_retries_once_then_succeeds(monkeypatch):
    from app.services.providers.ollama_provider import OLLAMA_PROVIDER
    monkeypatch.setattr(task_engine, "_ollama_available", lambda: True)
    attempts = {"n": 0}

    def flaky(_payload):
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise RuntimeError("transient")
        return {"ok": True, "text": "Here is the answer.", "model": "qwen-test"}

    monkeypatch.setattr(OLLAMA_PROVIDER, "complete", flaky)
    t = _mk("running", prompt="what is an api")
    ok = await task_engine._local_general_answer(t.id, f"rid-{t.id}",
                                                 "what is an api")
    assert ok is True and attempts["n"] == 2
    final = TASK_STORE.get(t.id, include_logs=True)
    assert final.status == "succeeded"
    assert any("retry 1/2" in l.message for l in (final.logs or []))
    assert any(s["kind"] == "retry" for s in TASK_STORE.steps(t.id))


@pytest.mark.asyncio
async def test_local_answer_two_failures_degrade_honestly(monkeypatch):
    from app.services.providers.ollama_provider import OLLAMA_PROVIDER
    monkeypatch.setattr(task_engine, "_ollama_available", lambda: True)

    def always_fail(_payload):
        raise RuntimeError("down")

    monkeypatch.setattr(OLLAMA_PROVIDER, "complete", always_fail)
    t = _mk("running", prompt="what is an api")
    ok = await task_engine._local_general_answer(t.id, f"rid-{t.id}",
                                                 "what is an api")
    assert ok is False
    assert TASK_STORE.get(t.id).status == "running"  # caller decides the end state
