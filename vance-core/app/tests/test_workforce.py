"""Workforce orchestration tests.

Isolated to a temp store via VANCE_WORKFORCE_STORE so the real workforce.json is
never touched. Core invariants: planning is deterministic (same objective ->
same plan), no model is called, and roles report honest pre-run states
(planned/needs_model) — never "done". Under the hermetic suite (OpenClaw
disabled) the runtime is unavailable, so roles are needs_model.
"""

from __future__ import annotations

import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def wf(monkeypatch):
    """Fresh Workforce bound to a temp store."""
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-wf-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_WORKFORCE_STORE", tmp)
    import importlib
    from app.services import workforce as wf_mod
    importlib.reload(wf_mod)
    yield wf_mod.WORKFORCE
    try:
        os.remove(tmp)
    except OSError:
        pass


def test_plan_is_deterministic(wf):
    from app.services import workforce as wf_mod
    a = wf_mod.plan("watch Google Classroom and draft my homework")
    b = wf_mod.plan("watch Google Classroom and draft my homework")
    assert [r.role for r in a] == [r.role for r in b]
    assert [r.goal for r in a] == [r.goal for r in b]


def test_plan_includes_spine(wf):
    from app.services import workforce as wf_mod
    roles = wf_mod.plan("do something generic")
    role_names = {r.role for r in roles}
    assert {"planner", "research", "writer"} <= role_names


def test_plan_adds_operator_and_inbox_on_cue(wf):
    from app.services import workforce as wf_mod
    roles = wf_mod.plan("watch my inbox and organize files for the coffee shop restock")
    names = {r.role for r in roles}
    assert "inbox" in names      # cued by "inbox"
    assert "operator" in names   # cued by "files" / "restock"


def test_roles_are_needs_model_without_runtime(wf):
    # Hermetic suite disables OpenClaw -> runtime unavailable -> needs_model.
    t = wf.create(objective="plan and draft a study guide")
    assert t.status in ("needs_model", "planned")
    # No role is ever "done" straight out of a deterministic plan.
    assert all(r.status != "done" for r in t.roles)
    # With no runtime every role should be needs_model.
    assert all(r.status == "needs_model" for r in t.roles)
    assert t.status == "needs_model"


def test_create_validates(wf):
    with pytest.raises(ValueError):
        wf.create(objective="   ")


def test_cancel_blocks_roles(wf):
    t = wf.create(objective="draft an email to the team")
    cancelled = wf.cancel(t.id)
    assert cancelled is not None
    assert cancelled.status == "cancelled"
    assert all(r.status == "blocked" for r in cancelled.roles)
    assert wf.cancel("team_missing") is None


def test_advance_moves_role_and_aggregates(wf):
    t = wf.create(objective="research the market")
    role = t.roles[0].role
    updated = wf.advance(t.id, role, "running")
    assert updated is not None
    assert any(r.role == role and r.status == "running" for r in updated.roles)
    assert updated.status == "running"
    with pytest.raises(ValueError):
        wf.advance(t.id, role, "finished")  # invalid status


def test_status_is_honest(wf):
    wf.create(objective="x")
    st = wf.status()
    assert st["deterministic_planning"] is True
    assert st["runtime_available"] is False  # hermetic
    assert "no_payment" in st["sandbox"]


def test_persistence_survives_reload(monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-wf-persist-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_WORKFORCE_STORE", tmp)
    import importlib
    from app.services import workforce as m
    importlib.reload(m)
    t = m.WORKFORCE.create(objective="remember me")
    importlib.reload(m)
    assert any(x.id == t.id for x in m.WORKFORCE.list())
    try:
        os.remove(tmp)
    except OSError:
        pass


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_workforce_routes(client, monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-wf-routes-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_WORKFORCE_STORE", tmp)
    import importlib
    from app.services import workforce as m
    importlib.reload(m)

    created = client.post("/api/v3/workforce",
                          json={"objective": "watch classroom and plan study"},
                          headers=DEV)
    assert created.status_code == 200
    tid = created.json()["team"]["id"]

    listed = client.get("/api/v3/workforce", headers=DEV).json()
    assert any(t["id"] == tid for t in listed["teams"])

    one = client.get(f"/api/v3/workforce/{tid}", headers=DEV).json()
    assert one["team"]["id"] == tid
    assert all(r["status"] != "done" for r in one["team"]["roles"])

    cancelled = client.post(f"/api/v3/workforce/{tid}/cancel", headers=DEV).json()
    assert cancelled["team"]["status"] == "cancelled"

    assert client.get(f"/api/v3/workforce/team_missing", headers=DEV).status_code == 404
    # unauth is rejected
    assert client.get("/api/v3/workforce").status_code in (401, 403)
    try:
        os.remove(tmp)
    except OSError:
        pass
