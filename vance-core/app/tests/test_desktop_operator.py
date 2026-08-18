"""Tests for the desktop operator (T2a). The vision-model seam is mocked so the
gate runs without keys or the optional deps. Covers gating, the approval flow,
the action allowlist, rejection, and the per-task cap."""
from __future__ import annotations

import pytest

from app.services import desktop_operator as op


def test_plan_rejects_disallowed_action(monkeypatch):
    monkeypatch.setattr(op, "_run_vision_model", lambda i, s: {"type": "delete", "x": 1, "y": 2})
    with pytest.raises(ValueError):
        op.DesktopOperator().plan_action("do x", screen_b64="x")


def test_plan_then_approve_executes(monkeypatch):
    monkeypatch.setattr(op, "_run_vision_model", lambda i, s: {"type": "click", "x": 10, "y": 20})
    o = op.DesktopOperator()
    monkeypatch.setattr(o, "_do_execute", lambda a: {"ok": True})
    planned = o.plan_action("click the button", screen_b64="x")
    assert planned["proposed_action"]["type"] == "click"
    assert "id" in planned
    res = o.execute_approved(planned["id"])
    assert res["executed"] is True


def test_reject_drops_pending(monkeypatch):
    monkeypatch.setattr(op, "_run_vision_model", lambda i, s: {"type": "move", "x": 1, "y": 1})
    o = op.DesktopOperator()
    planned = o.plan_action("move", screen_b64="x")
    assert o.reject(planned["id"]) is True
    with pytest.raises(KeyError):
        o.execute_approved(planned["id"])


def test_needs_model_when_no_vision_model(monkeypatch):
    monkeypatch.setattr(op, "model_available", lambda: (False, None))
    with pytest.raises(op.DesktopOperatorUnavailable) as ei:
        op._run_vision_model("x", "y")
    assert ei.value.reason == "needs_model"


def test_per_task_action_cap(monkeypatch):
    monkeypatch.setattr(op, "_run_vision_model", lambda i, s: {"type": "click", "x": 1, "y": 1})
    monkeypatch.setenv("VANCE_DESKTOP_MAX_ACTIONS", "1")
    o = op.DesktopOperator()
    monkeypatch.setattr(o, "_do_execute", lambda a: {"ok": True})
    p1 = o.plan_action("c1", screen_b64="x", task_id="T")
    p2 = o.plan_action("c2", screen_b64="x", task_id="T")
    o.execute_approved(p1["id"])
    with pytest.raises(RuntimeError):
        o.execute_approved(p2["id"])
