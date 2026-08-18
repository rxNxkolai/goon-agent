"""Task engine × OpenClaw agent-loop — gated, honest, Notepad intact."""

from __future__ import annotations

import pytest

from app.schemas.tasks import BackendTask
from app.services import native_desktop, openclaw_session, task_engine
from app.services.openclaw_session import AgentLoopReadiness, SessionRun
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

RESEARCH = ("Find the cheapest Air Force 1s in size 9.5 and make a "
            "comparison. Do not buy anything.")


def _mk(prompt):
    t = BackendTask(user_prompt=prompt)
    TASK_STORE.create(t)
    rid = f"rid-{t.id}"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    return t.id, rid


def _not_ready(reason=("API key for provider 'openai' not set "
                       "(env OPENAI_API_KEY [MISSING]). Configure API "
                       "provider or set the required API key.")):
    return AgentLoopReadiness(True, True, "openai", "gpt-4o-mini", False,
                              False, reason, False, "OPENAI_API_KEY")


def _ready():
    return AgentLoopReadiness(True, True, "openai", "gpt-4o-mini", True, True,
                              "agent loop ready (provider=openai, "
                              "model=gpt-4o-mini)", True, "OPENAI_API_KEY")


@pytest.mark.asyncio
async def test_research_degrades_honestly_when_loop_unavailable(monkeypatch):
    monkeypatch.setattr(openclaw_session, "readiness", _not_ready)
    tid, rid = _mk(RESEARCH)
    await task_engine.run_task(tid, rid, RESEARCH, "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "succeeded"
    assert f.status_reason == "research_only"
    assert f.state_json["openclaw_agent_loop"] is False
    blocker = f.state_json["openclaw_blocker"]
    assert "ollama" not in blocker.lower()           # no Ollama dependency
    assert "OPENAI_API_KEY" in blocker               # API-provider blocker
    assert "Configure API provider" in blocker
    assert f.state_json["purchased"] is False  # payment guard intact


@pytest.mark.asyncio
async def test_research_runs_loop_when_ready(monkeypatch):
    monkeypatch.setattr(openclaw_session, "readiness", _ready)

    async def fake_create(task_id, *, label, model=None):
        return "vance:oc:k1", "ok"

    async def fake_run(key, message):
        r = SessionRun(key=key, task_id="t")
        r.events = [{"kind": "agent_reasoning", "summary": "comparing prices",
                     "tool_name": None},
                    {"kind": "tool_started", "summary": "browser",
                     "tool_name": "browser"}]
        r.completed = True
        return r

    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "create_session",
                        fake_create)
    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "run", fake_run)
    tid, rid = _mk(RESEARCH)
    await task_engine.run_task(tid, rid, RESEARCH, "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "succeeded"
    assert f.status_reason == "openclaw_completed"
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "execution_mode_selected" in kinds
    assert "usage" in kinds and "task_completed" in kinds


@pytest.mark.asyncio
async def test_loop_failure_is_honest_not_faked(monkeypatch):
    monkeypatch.setattr(openclaw_session, "readiness", _ready)

    async def fake_create(task_id, *, label, model=None):
        return "vance:oc:k2", "ok"

    async def fake_run(key, message):
        r = SessionRun(key=key, task_id="t")
        r.failed = True
        r.error = "sessions.send failed: model error"
        return r

    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "create_session",
                        fake_create)
    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "run", fake_run)
    tid, rid = _mk(RESEARCH)
    await task_engine.run_task(tid, rid, RESEARCH, "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "failed"
    assert f.status_reason == "openclaw_incomplete"
    assert "model error" in f.error_message
    assert "task_completed" not in [e.kind for e in HUB.buffered(rid)]


@pytest.mark.asyncio
async def test_ready_but_session_create_scope_denied_degrades_honestly(monkeypatch):
    """Provider readiness green, but OpenClaw denies sessions.create at a
    deeper layer (device-auth scope). Must NOT fake a completed loop —
    degrade with the EXACT create blocker recorded (never None)."""
    monkeypatch.setattr(openclaw_session, "readiness", _ready)

    async def fake_create(task_id, *, label, model=None):
        return None, "missing scope: operator.write"

    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "create_session",
                        fake_create)
    tid, rid = _mk(RESEARCH)
    await task_engine.run_task(tid, rid, RESEARCH, "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "succeeded"
    assert f.status_reason == "research_only"
    assert f.state_json["openclaw_agent_loop"] is False     # loop did NOT run
    blk = f.state_json["openclaw_blocker"]
    assert blk is not None                                   # never faked None
    assert "sessions.create failed" in blk
    assert "operator.write" in blk
    assert f.state_json["purchased"] is False                # payment intact
    kinds = [e.kind for e in HUB.buffered(rid)]
    assert "task_completed" in kinds                          # research_only completes
    # but NOT as an OpenClaw-run success
    assert "OpenClaw agent loop completed" not in f.result_summary


@pytest.mark.asyncio
async def test_payment_blocked_before_any_session(monkeypatch):
    # readiness must never even be consulted for a blocked payment task.
    called = {"r": False}

    def boom():
        called["r"] = True
        return _ready()

    monkeypatch.setattr(openclaw_session, "readiness", boom)
    tid, rid = _mk("Buy Air Force 1s in size 9.5.")
    await task_engine.run_task(tid, rid, "Buy Air Force 1s in size 9.5.",
                               "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "failed" and f.status_reason == "payment_blocked"
    assert called["r"] is False  # payment gate short-circuits before session


@pytest.mark.asyncio
async def test_notepad_routes_to_openclaw_not_native_by_default(monkeypatch):
    """Product path: a Notepad prompt (no dev flag) goes through the REAL
    OpenClaw session — NOT the native fallback."""
    monkeypatch.delenv("VANCE_DEV_NATIVE_TOOLS", raising=False)
    monkeypatch.setattr(openclaw_session, "readiness", _ready)

    async def fake_create(task_id, *, label, model=None):
        return "vance:oc:np", "ok"

    async def fake_run(key, message):
        r = SessionRun(key=key, task_id="t")
        r.events = [{"kind": "tool_started", "summary": "desktop",
                     "tool_name": "desktop"}]
        r.completed = True
        return r

    native_called = {"v": False}
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda *a, **k: native_called.__setitem__("v", True))
    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "create_session",
                        fake_create)
    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "run", fake_run)
    tid, rid = _mk("Open Notepad and write a short plan for my day.")
    await task_engine.run_task(tid, rid,
                               "Open Notepad and write a short plan for my day.",
                               "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "succeeded"
    assert f.status_reason == "openclaw_completed"        # via OpenClaw
    assert "guarded native path" not in (f.result_summary or "")
    assert native_called["v"] is False                    # native NOT used


@pytest.mark.asyncio
async def test_notepad_native_only_with_explicit_dev_flag(monkeypatch):
    """The native path is reachable ONLY behind the explicit dev flag."""
    monkeypatch.setenv("VANCE_DEV_NATIVE_TOOLS", "1")
    monkeypatch.setattr(openclaw_session, "readiness", _ready)
    import tempfile, time
    from pathlib import Path
    fp = Path(tempfile.gettempdir()) / f"oc-np-{time.time()}.txt"
    fp.write_text(task_engine._PLAN_TEXT, encoding="utf-8")
    monkeypatch.setattr(native_desktop, "is_supported", lambda: True)
    monkeypatch.setattr(native_desktop, "notepad_running", lambda: True)
    monkeypatch.setattr(native_desktop, "open_notepad_with_text",
                        lambda t: native_desktop.DesktopResult(
                            True, "opened", pid=1, file=str(fp)))
    tid, rid = _mk("Open Notepad and write a short plan for my day.")
    await task_engine.run_task(tid, rid,
                               "Open Notepad and write a short plan for my day.",
                               "dev-user-id")
    f = TASK_STORE.get(tid)
    assert f.status == "succeeded"
    assert "guarded native path" in f.result_summary  # dev-only native
