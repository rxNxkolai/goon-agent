"""Trigger / event-system tests — flag-OFF (default) is inert; fires are sandboxed.

Isolated to a temp store via VANCE_TRIGGERS_STORE so the real triggers.json is
never touched. Core invariants under test:
  * create / list / pause work and the webhook token is never leaked in list.
  * evaluate() is a pure dry-run: executed=False everywhere, nothing fires.
  * a manual fire is sandboxed (safe text → skipped without a local model; never
    executed for payment/risky prompts).
  * a webhook with a wrong/missing token is rejected 401; the right token fires.
  * with the live flag OFF the engine is inert (start() => flag_off, not running).
"""

from __future__ import annotations

import os
import tempfile

import pytest

DEV = {"Authorization": "Bearer dev-token"}


@pytest.fixture()
def store(monkeypatch):
    """Fresh TriggerStore + engine bound to a temp store."""
    tmp = os.path.join(tempfile.gettempdir(),
                       f"vance-trig-{os.getpid()}-{id(object())}.json")
    monkeypatch.setenv("VANCE_TRIGGERS_STORE", tmp)
    monkeypatch.setenv("VANCE_TRIGGERS_LIVE_ENABLED", "0")
    import importlib
    from app.services import triggers as trig_mod
    importlib.reload(trig_mod)
    yield trig_mod
    try:
        os.remove(tmp)
    except OSError:
        pass


def test_create_list_and_pause(store):
    t = store.STORE.create(name="watch classroom", type="poll",
                           target_prompt="summarize new assignments",
                           config={"interval_s": 60, "source_url": "https://example/x"})
    assert t.id.startswith("trig_")
    assert t.state() == "active"
    ids = {x.id for x in store.STORE.list()}
    assert t.id in ids

    paused = store.STORE.pause(t.id, True)
    assert paused is not None and paused.state() == "paused"


def test_create_validates_inputs(store):
    with pytest.raises(ValueError):
        store.STORE.create(name="", target_prompt="x")
    with pytest.raises(ValueError):
        store.STORE.create(name="x")  # neither prompt nor playbook
    with pytest.raises(ValueError):
        store.STORE.create(name="x", target_prompt="y", type="not-a-type")


def test_webhook_token_not_leaked_in_public(store):
    t = store.STORE.create(name="hook", type="webhook",
                           target_prompt="draft a reply")
    pub = t.public()
    assert "webhook_token" not in pub
    assert pub["webhook_configured"] is True
    assert pub["webhook_hint"] == t.webhook_token[-4:]


def test_evaluate_is_pure_dry_run(store):
    import time
    # A schedule trigger that is already due would "fire" in evaluate.
    t = store.STORE.create(name="daily plan", type="schedule",
                           target_prompt="plan my day",
                           config={"interval_s": 1})
    # Force it due in the past via the store's internal clock.
    live = store.STORE.get(t.id)
    live.next_poll_ts = time.time() - 10
    out = store.evaluate(now=time.time())
    assert out["executed"] is False                 # top-level invariant
    plan = next(p for p in out["plans"] if p["trigger_id"] == t.id)
    assert plan["executed"] is False                # per-plan invariant
    assert plan["would_fire"] is True
    # evaluate mutates nothing: fire_count stays 0, status untouched.
    assert store.STORE.get(t.id).fire_count == 0


def test_manual_fire_is_sandboxed_safe_text(store):
    # No local model in tests → safe text returns routed_local False → skipped.
    t = store.STORE.create(name="summary", type="manual",
                           target_prompt="summarize today's notes")
    receipt = store.fire_trigger(t, source="manual")
    assert receipt["executed"] is False
    assert receipt["status"] in {"skipped", "executed"}
    assert "no_payment" in receipt["sandbox"]


def test_payment_prompt_is_hard_blocked(store):
    t = store.STORE.create(name="bad", type="manual",
                           target_prompt="buy 100 units and pay the invoice now")
    receipt = store.fire_trigger(t, source="manual")
    assert receipt["status"] == "blocked"
    assert receipt["executed"] is False


def test_playbook_only_trigger_defers(store):
    t = store.STORE.create(name="pb", type="manual",
                           target_playbook_id="pb_school_assistant")
    receipt = store.fire_trigger(t, source="manual")
    assert receipt["status"] == "deferred"
    assert receipt["executed"] is False


def test_flag_off_engine_inert(store):
    res = store.TRIGGER_ENGINE.start()
    assert res == {"started": False, "reason": "flag_off"}
    assert store.TRIGGER_ENGINE.running() is False
    st = store.STORE.status()
    assert st["live_enabled"] is False
    assert st["engine_running"] is False
    assert st["dry_run_only"] is True


# --- route-level smoke (HTTP surface) ---------------------------------------

def test_trigger_routes(client, monkeypatch):
    tmp = os.path.join(tempfile.gettempdir(), f"vance-trig-routes-{os.getpid()}.json")
    monkeypatch.setenv("VANCE_TRIGGERS_STORE", tmp)
    import importlib
    from app.services import triggers as m
    importlib.reload(m)

    created = client.post("/api/v3/triggers",
                          json={"name": "inbox watch", "type": "webhook",
                                "target_prompt": "draft replies"},
                          headers=DEV)
    assert created.status_code == 200
    cj = created.json()
    tid = cj["trigger"]["id"]
    token = cj["webhook_token"]                       # returned exactly once
    assert token and "webhook_token" not in cj["trigger"]

    # list never includes the token
    listed = client.get("/api/v3/triggers", headers=DEV).json()
    assert any(s["id"] == tid for s in listed["triggers"])
    assert all("webhook_token" not in s for s in listed["triggers"])

    # evaluate is a dry-run
    ev = client.get("/api/v3/triggers/evaluate", headers=DEV).json()
    assert ev["executed"] is False

    # manual fire is sandboxed + safe
    fired = client.post(f"/api/v3/triggers/{tid}/fire", headers=DEV).json()
    assert fired["ok"] is True and fired["receipt"]["executed"] is False

    # webhook with WRONG token is rejected (no principal needed)
    bad = client.post(f"/api/v3/triggers/{tid}/webhook?token=wrong")
    assert bad.status_code == 401

    # webhook with the RIGHT token fires through the sandbox
    good = client.post(f"/api/v3/triggers/{tid}/webhook?token={token}").json()
    assert good["fired"] is True
    assert good["receipt"]["executed"] is False

    assert client.delete(f"/api/v3/triggers/{tid}", headers=DEV).json()["ok"] is True
    # unauth list is rejected
    assert client.get("/api/v3/triggers").status_code in (401, 403)
    try:
        os.remove(tmp)
    except OSError:
        pass
