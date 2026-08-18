"""Tool Forge tests.

Isolated to a temp store via VANCE_FORGE_STORE so the real forge_tools.json is
never touched. Core invariants: the registry + governance are real and
persisted, but RUNNING is GATED. Under the hermetic suite (OpenClaw disabled)
no exec runtime is reachable, so a run of a registered tool returns
ran:false, reason:"runtime_unavailable" — authored code is never executed
in-process.
"""

from __future__ import annotations

import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def forge(monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-forge-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_FORGE_STORE", tmp)
    import importlib
    from app.services import tool_builder as f_mod
    importlib.reload(f_mod)
    yield f_mod.TOOL_BUILDER
    try:
        os.remove(tmp)
    except OSError:
        pass


def test_create_defaults_to_draft(forge):
    t = forge.create(name="word-count", description="count words")
    assert t.id.startswith("forge_")
    assert t.status == "draft"
    assert t.language == "python"


def test_create_validates(forge):
    with pytest.raises(ValueError):
        forge.create(name="")
    with pytest.raises(ValueError):
        forge.create(name="x", language="rust")


def test_patch_only_edits_drafts_fields(forge):
    t = forge.create(name="x")
    patched = forge.patch(t.id, description="new desc", code="print(1)")
    assert patched is not None
    assert patched.description == "new desc"
    assert patched.code == "print(1)"
    # status is not patchable via patch()
    assert patched.status == "draft"
    assert forge.patch("forge_missing", description="z") is None


def test_register_promotes(forge):
    t = forge.create(name="x")
    reg = forge.register(t.id)
    assert reg is not None and reg.status == "registered"


def test_run_draft_is_not_registered(forge):
    t = forge.create(name="x", code="print('hi')")
    res = forge.run(t.id, {})
    assert res["ran"] is False
    assert res["reason"] == "not_registered"


def test_run_registered_is_runtime_gated(forge):
    # Hermetic suite: OpenClaw disabled -> no exec runtime -> honest gate.
    t = forge.create(name="x", code="print('hi')")
    forge.register(t.id)
    res = forge.run(t.id, {"a": 1})
    assert res["ran"] is False
    assert res["reason"] == "runtime_unavailable"


def test_run_missing(forge):
    assert forge.run("forge_missing", {})["reason"] == "not_found"


def test_delete(forge):
    t = forge.create(name="temp")
    assert forge.delete(t.id) is True
    assert forge.get(t.id) is None
    assert forge.delete("forge_missing") is False


def test_status_reports_gate(forge):
    forge.create(name="x")
    st = forge.status()
    assert st["run_gated"] is True
    assert st["runtime_available"] is False  # hermetic
    assert "no_in_process_exec" in st["sandbox"]


def test_persistence_survives_reload(monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-forge-persist-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_FORGE_STORE", tmp)
    import importlib
    from app.services import tool_builder as m
    importlib.reload(m)
    t = m.TOOL_BUILDER.create(name="persist", code="x=1")
    importlib.reload(m)
    assert any(x.id == t.id for x in m.TOOL_BUILDER.list())
    try:
        os.remove(tmp)
    except OSError:
        pass


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_forge_routes(client, monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-forge-routes-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_FORGE_STORE", tmp)
    import importlib
    from app.services import tool_builder as m
    importlib.reload(m)

    created = client.post("/api/v3/forge",
                          json={"name": "echo-tool", "code": "print('x')"},
                          headers=DEV)
    assert created.status_code == 200
    fid = created.json()["tool"]["id"]
    assert created.json()["tool"]["status"] == "draft"

    listed = client.get("/api/v3/forge", headers=DEV).json()
    assert any(t["id"] == fid for t in listed["tools"])

    # run a draft -> not_registered
    draft_run = client.post(f"/api/v3/forge/{fid}/run", json={"args": {}},
                            headers=DEV).json()
    assert draft_run["result"]["reason"] == "not_registered"

    reg = client.post(f"/api/v3/forge/{fid}/register", headers=DEV).json()
    assert reg["tool"]["status"] == "registered"

    # run registered -> runtime gate (hermetic: unavailable)
    run = client.post(f"/api/v3/forge/{fid}/run", json={"args": {"a": 1}},
                      headers=DEV).json()
    assert run["result"]["ran"] is False
    assert run["result"]["reason"] == "runtime_unavailable"

    assert client.delete(f"/api/v3/forge/{fid}", headers=DEV).json()["ok"] is True
    assert client.get(f"/api/v3/forge/{fid}", headers=DEV).status_code == 404
    # unauth is rejected
    assert client.get("/api/v3/forge").status_code in (401, 403)
    try:
        os.remove(tmp)
    except OSError:
        pass
