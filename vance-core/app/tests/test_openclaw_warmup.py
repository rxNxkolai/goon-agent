"""OpenClaw warm-up tests — disabled-by-default, scheduling, honest status.

Session-runner calls are stubbed on the singleton INSTANCE (instance attrs
shadow the class methods) so these tests never make a real OpenClaw call and
are robust to suite ordering (pytest-randomly).
"""

from __future__ import annotations

import asyncio

from app.config import (openclaw_warmup_enabled, openclaw_warmup_prompt,
                        openclaw_warmup_timeout_s)
from app.services.openclaw_warmup import OpenClawWarmup


class _Run:
    provider_reply_observed = True
    abort_signature = None
    error = None


def test_disabled_by_default(monkeypatch):
    monkeypatch.delenv("VANCE_OPENCLAW_WARMUP_ENABLED", raising=False)
    assert openclaw_warmup_enabled() is False


def test_warmup_prompt_default_is_safe(monkeypatch):
    monkeypatch.delenv("VANCE_OPENCLAW_WARMUP_PROMPT", raising=False)
    p = openclaw_warmup_prompt().lower()
    assert p == "reply with ok."
    for verb in ("buy", "purchase", "checkout", "pay", "send", "delete"):
        assert verb not in p


def test_warmup_timeout_default_and_parse(monkeypatch):
    monkeypatch.delenv("VANCE_OPENCLAW_WARMUP_TIMEOUT_S", raising=False)
    assert openclaw_warmup_timeout_s() == 300.0
    monkeypatch.setenv("VANCE_OPENCLAW_WARMUP_TIMEOUT_S", "45")
    assert openclaw_warmup_timeout_s() == 45.0
    monkeypatch.setenv("VANCE_OPENCLAW_WARMUP_TIMEOUT_S", "garbage")
    assert openclaw_warmup_timeout_s() == 300.0


def test_disabled_schedule_does_nothing(monkeypatch):
    monkeypatch.delenv("VANCE_OPENCLAW_WARMUP_ENABLED", raising=False)
    w = OpenClawWarmup()
    w.schedule()
    s = w.status()
    assert s["enabled"] is False
    assert s["attempted"] is False
    assert s["running"] is False
    assert s["success"] is None
    assert w._task is None  # no background task, no token spend


def _stub_session(monkeypatch, *, create=None, run=None):
    """Stub the OPENCLAW_SESSION singleton's methods as INSTANCE attributes
    (shadow the class methods; no `self`) and force WS state live."""
    from app.services import openclaw_session as ocs
    from app.services import openclaw_ws as ocw

    async def _default_create(task_id, *, label, model=None):
        return "warmkey", "ok"

    async def _default_run(key, message):
        return _Run()

    monkeypatch.setattr(ocs.OPENCLAW_SESSION, "create_session",
                        create or _default_create, raising=False)
    monkeypatch.setattr(ocs.OPENCLAW_SESSION, "run",
                        run or _default_run, raising=False)
    monkeypatch.setattr(ocw.OPENCLAW_WS, "_state", "live", raising=False)


def test_enabled_schedules_background_task(monkeypatch):
    monkeypatch.setenv("VANCE_OPENCLAW_WARMUP_ENABLED", "1")
    monkeypatch.delenv("VANCE_DISABLE_OPENCLAW", raising=False)

    async def _drive():
        async def _run(key, message):
            assert message == "Reply with OK."
            return _Run()
        _stub_session(monkeypatch, run=_run)
        w = OpenClawWarmup()
        w.schedule()
        assert w._task is not None  # background task created
        await asyncio.wait_for(w._task, timeout=5.0)
        s = w.status()
        assert s["enabled"] is True
        assert s["attempted"] is True
        assert s["running"] is False
        assert s["success"] is True
        assert s["provider_reply_observed"] is True
        assert s["duration_s"] is not None

    asyncio.run(_drive())


def test_enabled_failure_is_honest(monkeypatch):
    monkeypatch.setenv("VANCE_OPENCLAW_WARMUP_ENABLED", "1")
    monkeypatch.delenv("VANCE_DISABLE_OPENCLAW", raising=False)

    async def _drive():
        async def _fail_create(task_id, *, label, model=None):
            return None, "create failed"
        _stub_session(monkeypatch, create=_fail_create)
        w = OpenClawWarmup()
        w.schedule()
        await asyncio.wait_for(w._task, timeout=5.0)
        s = w.status()
        assert s["success"] is False
        assert s["error"] and "create failed" in s["error"]

    asyncio.run(_drive())


def test_schedule_is_idempotent(monkeypatch):
    monkeypatch.setenv("VANCE_OPENCLAW_WARMUP_ENABLED", "1")
    monkeypatch.delenv("VANCE_DISABLE_OPENCLAW", raising=False)

    async def _drive():
        async def _slow_run(key, message):
            await asyncio.sleep(0.05)
            return _Run()
        _stub_session(monkeypatch, run=_slow_run)
        w = OpenClawWarmup()
        w.schedule()
        first = w._task
        w.schedule()  # second call must not start a new task
        assert w._task is first
        await asyncio.wait_for(w._task, timeout=5.0)

    asyncio.run(_drive())
