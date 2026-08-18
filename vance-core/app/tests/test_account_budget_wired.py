"""T6: the monthly account cap is WIRED into the live path.

Covers: SQLite persistence of month totals for the persist-enabled singleton
(survives a store reload), the dynamic env cap, the _account recording path
pausing Nightshift at the cap, and the task preflight gate ending new model
work as cost_capped/monthly_cap.

Note: task_engine binds TASK_STORE at import, so engine-path tests use the
ORIGINAL process store (like test_task_engine_approvals.py) and isolate the
ACCOUNT_BUDGET_GUARD singleton state instead (persistence off + reset).
"""

from __future__ import annotations

import importlib
import os

import pytest

import app.services.task_store as _task_store_module
from app.services.account_budget import ACCOUNT_BUDGET_GUARD, AccountBudgetGuard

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


@pytest.fixture()
def _isolated_singleton():
    """Quiesce the process singleton: no persistence, clean totals."""
    prev_persist = ACCOUNT_BUDGET_GUARD._persist_enabled
    prev_loaded = ACCOUNT_BUDGET_GUARD._persisted_loaded
    ACCOUNT_BUDGET_GUARD._persist_enabled = False
    ACCOUNT_BUDGET_GUARD._persisted_loaded = True
    ACCOUNT_BUDGET_GUARD.reset()
    yield ACCOUNT_BUDGET_GUARD
    ACCOUNT_BUDGET_GUARD.reset()
    ACCOUNT_BUDGET_GUARD._persist_enabled = prev_persist
    ACCOUNT_BUDGET_GUARD._persisted_loaded = prev_loaded


def _fresh_store(tmp_path, monkeypatch):
    monkeypatch.setenv("VANCE_TASK_STORE_DB", str(tmp_path / "tasks.db"))
    import app.services.task_store as ts
    importlib.reload(ts)
    return ts


def test_month_totals_persist_across_reload(tmp_path, monkeypatch):
    _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "10")
    g1 = AccountBudgetGuard(persist=True)
    g1.add_and_check("local", incoming_cost_usd=2.5)
    g1.add_and_check("local", incoming_cost_usd=1.5)
    assert g1.month_total("local") == 4.0
    # New guard instance + reloaded store (same db) sees the persisted total.
    _fresh_store(tmp_path, monkeypatch)
    g2 = AccountBudgetGuard(persist=True)
    assert g2.month_total("local") == 4.0


def test_adhoc_guards_never_persist(tmp_path, monkeypatch):
    _fresh_store(tmp_path, monkeypatch)
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "10")
    g1 = AccountBudgetGuard(cap_usd=10.0)  # ad-hoc: in-memory only
    g1.add_and_check("a", incoming_cost_usd=5.0)
    g2 = AccountBudgetGuard(cap_usd=10.0)
    assert g2.month_total("a") == 0.0


def test_env_cap_is_dynamic(monkeypatch):
    g = AccountBudgetGuard()  # follows the env
    monkeypatch.delenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", raising=False)
    assert g.enabled is False
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "15")
    assert g.enabled is True and g.cap_usd == 15.0


@pytest.mark.asyncio
async def test_account_path_pauses_nightshift_at_cap(tmp_path, monkeypatch,
                                                     _isolated_singleton):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "0.000001")
    from app.schemas.tasks import BackendTask
    from app.services import autonomy_killswitch as ks
    from app.services import task_engine
    from app.services.task_store import TASK_STORE
    assert ks.paused() is False
    t = BackendTask(user_prompt="x", status="running")
    TASK_STORE.create(t)
    try:
        # A real (estimated) model-call record whose cost exceeds the tiny cap.
        await task_engine._account(t.id, f"rid-{t.id}", tier="T1",
                                   agent="atlas", in_tok=5000, out_tok=5000,
                                   reason="test model call", is_model_call=True)
        assert ks.paused() is True
        assert ks.status().get("reason") == "monthly_cap"
    finally:
        ks.resume_all()


@pytest.mark.asyncio
async def test_preflight_gate_caps_new_model_work(tmp_path, monkeypatch,
                                                  _isolated_singleton):
    monkeypatch.setenv("VANCE_AUTONOMY_PAUSE_FILE", str(tmp_path / "pause.json"))
    monkeypatch.setenv("VANCE_ACCOUNT_MONTHLY_CAP_USD", "1.00")
    from app.schemas.tasks import BackendTask
    from app.services import autonomy_killswitch as ks
    from app.services import task_engine
    from app.services.task_store import TASK_STORE
    from app.streaming.hub import HUB
    _isolated_singleton.add_and_check("local", incoming_cost_usd=1.00)  # at cap
    prompt = "Write a short poem about the sea."
    t = BackendTask(user_prompt=prompt, status="running")
    TASK_STORE.create(t)
    rid = f"rid-{t.id}"
    HUB.register_owner(rid, "dev-user-id", task_id=t.id)
    try:
        await task_engine.run_task(t.id, rid, prompt, "dev-user-id")
        final = TASK_STORE.get(t.id)
        assert final.status == "cost_capped"
        assert final.status_reason == "monthly_cap"
        kinds = [e.kind for e in HUB.buffered(rid)]
        assert "budget_exceeded" in kinds and "task_completed" not in kinds
    finally:
        ks.resume_all()
