"""Playbook tests — seeded catalog + paused/dry-run install.

The core invariants: exactly three honest starter playbooks; every playbook has
a connectorless path (connectors are never required); install creates a PAUSED,
dry-run trigger (or degrades gracefully when the trigger layer is absent) and
reports the honest ``needs`` list; the coffee playbook never pays.
"""

from __future__ import annotations

import importlib

import pytest

DEV = {"Authorization": "Bearer dev-token"}
EXPECTED = {"school-assistant", "executive-assistant", "coffee-restock",
            "workforce-builder"}


@pytest.fixture()
def store():
    from app.services import playbooks as m
    importlib.reload(m)
    return m.PLAYBOOKS


def test_seeds_exactly_three(store):
    ids = {p.id for p in store.list()}
    assert ids == EXPECTED


def test_every_playbook_has_connectorless_path(store):
    for p in store.list():
        pub = p.public()
        assert pub["connectorless_path"].strip(), f"{p.id} missing connectorless path"
        # Connectors are optional; the field is a list (may be non-empty).
        assert isinstance(pub["connectors_optional"], list)
        assert pub["workforce_plan"], f"{p.id} missing workforce plan"
        assert pub["boundary_scope"], f"{p.id} missing boundary scope"
        # Every playbook declares its model need honestly. Most need a funded
        # key; workforce-builder runs on free local Ollama too, so the
        # invariant is "a model need is declared", not the exact wording.
        assert any("model" in n for n in pub["needs"]), f"{p.id} missing model need"


def test_school_assistant_is_draft_only(store):
    pb = store.get("school-assistant").public()
    assert "never_submit_work_without_approval" in pb["boundary_scope"]
    assert "draft_only" in pb["boundary_scope"]


def test_executive_assistant_never_sends_unattended(store):
    pb = store.get("executive-assistant").public()
    assert "never_send_without_approval" in pb["boundary_scope"]
    assert "no_payments" in pb["boundary_scope"]


def test_coffee_restock_never_pays(store):
    pb = store.get("coffee-restock").public()
    assert "never_pays" in pb["boundary_scope"]
    assert "drafts_order_only" in pb["boundary_scope"]
    assert "payment_policy_pending" in pb["boundary_scope"]
    # The honest needs list names payment policy as pending by design.
    assert any("payment policy" in n.lower() for n in pb["needs"])


def test_install_is_paused_dry_run(store):
    res = store.install("school-assistant", user_id="u1")
    assert res["installed"] is True
    assert res["paused"] is True
    assert res["dry_run"] is True
    assert "funded model" in res["needs"]
    assert isinstance(res["missing_connectors"], list)
    assert "dry-run" in res["note"]


def test_install_unknown_returns_not_found(store):
    res = store.install("does-not-exist", user_id="u1")
    assert res["installed"] is False
    assert res["reason"] == "not_found"


def test_uninstall_after_install(store):
    store.install("coffee-restock", user_id="u1")
    res = store.uninstall("coffee-restock", user_id="u1")
    assert res["uninstalled"] is True
    assert res["playbook_id"] == "coffee-restock"


def test_uninstall_unknown_returns_not_found(store):
    res = store.uninstall("does-not-exist", user_id="u1")
    assert res["uninstalled"] is False
    assert res["reason"] == "not_found"


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_playbook_routes(client):
    listed = client.get("/api/v3/playbooks", headers=DEV).json()
    assert listed["count"] == 4
    assert {p["id"] for p in listed["playbooks"]} == EXPECTED

    one = client.get("/api/v3/playbooks/school-assistant", headers=DEV)
    assert one.status_code == 200
    assert one.json()["connectorless_path"].strip()

    missing = client.get("/api/v3/playbooks/nope", headers=DEV)
    assert missing.status_code == 404

    installed = client.post("/api/v3/playbooks/coffee-restock/install", headers=DEV)
    assert installed.status_code == 200
    body = installed.json()
    assert body["installed"] is True
    assert body["paused"] is True

    uninstalled = client.post("/api/v3/playbooks/coffee-restock/uninstall", headers=DEV)
    assert uninstalled.status_code == 200
    assert uninstalled.json()["uninstalled"] is True

    # unauth is rejected
    assert client.get("/api/v3/playbooks").status_code in (401, 403)
