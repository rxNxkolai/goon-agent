"""Cooperative browser cancellation tests.

Real browser execution is gated off by default, so these test the cancellation
mechanism deterministically without a live browser: the registry/token, that
cancel kills the registered child, that a pre-cancelled run short-circuits, and
that the HTTP cancel route stops the registered run + marks the task cancelled.
"""

from __future__ import annotations

from app.services import browser_mcp_runner as runner
from app.services.browser_cancel import BROWSER_CANCEL, BrowserCancelToken

DEV = {"Authorization": "Bearer dev-token"}


def test_registry_register_cancel_release():
    tok = BROWSER_CANCEL.register("t-1")
    assert BROWSER_CANCEL.is_cancelled("t-1") is False
    out = BROWSER_CANCEL.cancel("t-1")
    assert out == {"found": True, "killed": False}  # no child was running
    assert BROWSER_CANCEL.is_cancelled("t-1") is True
    BROWSER_CANCEL.release("t-1")
    assert BROWSER_CANCEL.get("t-1") is None


def test_cancel_unknown_task_is_honest():
    assert BROWSER_CANCEL.cancel("nope") == {"found": False, "killed": False}


def test_token_cancel_kills_registered_child(monkeypatch):
    killed = {"proc": None}

    def fake_kill(proc):
        killed["proc"] = proc

    monkeypatch.setattr("app.services.browser_cancel._kill_tree", fake_kill)

    tok = BrowserCancelToken("t-2")
    sentinel = object()
    tok.holder["proc"] = sentinel
    assert tok.cancel() is True            # a child was present → killed
    assert killed["proc"] is sentinel
    assert tok.cancelled is True


def test_run_smoke_precancelled_short_circuits():
    # cancelled() already true → never spawns, returns honest cancelled (no fake).
    out = runner.run_smoke("https://example.com", allowed_domains=["example.com"],
                           timeout_s=5.0, cancelled=lambda: True)
    assert out["status"] == "cancelled"
    assert out["executed"] is False
    assert out["child_killed"] is False


def test_cancel_route_stops_run_and_marks_cancelled(client):
    from app.schemas.tasks import BackendTask
    from app.services.task_store import TASK_STORE

    t = BackendTask(title="browser cancel", user_prompt="[browser] x",
                    metadata_json={"kind": "browser_task"})
    TASK_STORE.create(t)
    # Simulate an in-flight browser run by registering a token (with a fake child).
    tok = BROWSER_CANCEL.register(t.id)
    killed = {"n": 0}

    class _FakeProc:
        def poll(self):
            return None  # "running"

    # avoid touching a real process tree
    import app.services.browser_cancel as bc
    orig = bc._kill_tree
    bc._kill_tree = lambda proc: killed.__setitem__("n", killed["n"] + 1)
    try:
        tok.holder["proc"] = _FakeProc()
        r = client.post(f"/api/v3/tasks/{t.id}/cancel")
        body = r.json()
        assert r.status_code == 200
        assert body["browser_run"] == {"found": True, "killed": True}
        assert killed["n"] == 1
        assert body["task"]["status"] == "cancelled"
        assert body["task"]["status_reason"] == "user_cancelled"
    finally:
        bc._kill_tree = orig
        BROWSER_CANCEL.release(t.id)
