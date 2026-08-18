"""Reflection Worker — flag-gated, proposes approval-gated memory candidates.

Flag OFF (default) = no-op. Flag ON = conservative heuristic over the user's OWN
words → memory inbox (pending, source-linked). Never auto-approves, never
injects, never raises.
"""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import reflection, task_engine
from app.services.memory_inbox import MEMORY_INBOX
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

DEV = {"Authorization": "Bearer dev-token"}


def test_heuristic_extracts_user_own_words():
    cands = reflection._heuristic_candidates(
        "Please help. I prefer concise answers and my timezone is EST.")
    joined = " | ".join(cands).lower()
    assert "concise" in joined and "timezone" in joined
    assert len(cands) <= reflection._MAX_CANDIDATES


def test_heuristic_proposes_nothing_when_no_signal():
    assert reflection._heuristic_candidates("open the calculator please") == []


def test_flag_off_is_noop():
    out = reflection.reflect_on_task("any")
    assert out == {"enabled": False, "proposed": 0}


def test_flag_on_proposes_to_inbox(monkeypatch):
    monkeypatch.setenv("VANCE_REFLECTION_ENABLED", "1")
    t = BackendTask(user_prompt="summarize this. I prefer dark mode and bullet points.")
    TASK_STORE.create(t)
    out = reflection.reflect_on_task(t.id)
    assert out["enabled"] is True and out["proposed"] >= 1
    assert out["mode"] == "heuristic"  # no Ollama daemon in tests
    linked = [i for i in MEMORY_INBOX.all() if i.task_id == t.id
              and (i.metadata or {}).get("origin") == "reflection"]
    assert len(linked) >= 1
    assert all(i.status == "pending" for i in linked)  # never auto-approved


@pytest.mark.asyncio
async def test_reflection_runs_after_task(monkeypatch):
    monkeypatch.setenv("VANCE_REFLECTION_ENABLED", "1")
    t = BackendTask(user_prompt="summarize my week. I prefer short replies.")
    TASK_STORE.create(t)
    rid = "rid-refl-2"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    await task_engine.run_task(t.id, rid, t.user_prompt, "dev-user-id")
    proposals = [i for i in MEMORY_INBOX.all() if i.task_id == t.id
                 and (i.metadata or {}).get("origin") == "reflection"]
    assert len(proposals) >= 1
    assert TASK_STORE.get(t.id).status == "succeeded"  # task not blocked


def test_status_is_secret_free():
    st = reflection.status()
    assert st["auto_approve"] is False and st["injects_prompt"] is False
    import json
    assert "sk-" not in json.dumps(st).lower()


def test_diagnostics_include_reflection(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert rt["reflection"]["auto_approve"] is False
