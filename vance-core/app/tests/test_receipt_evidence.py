"""Receipt evidence-of-completion tests (RESEARCH §2 — verify-before-narrate).

The receipt must support a success claim ONLY when there is concrete, state-
derived proof. Honest refusals and incomplete runs must NOT support success —
this is the anti-hallucinated-success invariant.
"""

from __future__ import annotations

from app.schemas.tasks import BackendTask
from app.services.receipt_builder import build_receipt
from app.services.task_store import TASK_STORE


def _make_task(*, status: str, state: dict, result_summary: str | None = None,
               status_reason: str | None = None) -> str:
    t = BackendTask(title="evidence test", user_prompt="do a thing",
                    metadata_json={"user_id": "local"})
    TASK_STORE.create(t)
    TASK_STORE.update(t.id, status=status, state_json=state,
                      result_summary=result_summary, status_reason=status_reason)
    return t.id


def test_plan_only_fallback_does_not_support_success():
    # Regression (found via live /chat): a "succeeded" plan_only task with the
    # OpenClaw gateway disconnected has a placeholder result_summary but did NOT
    # actually do the work — it must NOT support a success claim.
    tid = _make_task(
        status="succeeded", status_reason="plan_only",
        state={"openclaw_blocker": "OpenClaw WS not connected"},
        result_summary="Planned (not executed): general request — planning only")
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is False
    assert ev["verdict"] == "verified_no_success"


def test_executed_browser_action_supports_success():
    # A browser action that actually executed (state.executed True, no blocker)
    # is strong evidence — the receipt should verify success.
    tid = _make_task(status="succeeded", status_reason="browser_proceed_executed",
                     state={"executed": True, "browser_task": True})
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is True
    assert ev["verdict"] == "verified_success"


def test_refused_browser_action_does_not_support_success():
    # A refused/blocked browser run (executed False) must not support success.
    tid = _make_task(status="failed", status_reason="browser_provider_disabled",
                     state={"executed": False, "browser_task": True})
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is False
    assert ev["verdict"] == "verified_no_success"


def test_real_chat_reply_supports_success():
    # The genuine success path: provider reply observed, no blocker.
    tid = _make_task(status="succeeded", status_reason="openclaw_completed",
                     state={"provider_reply_observed": True, "executed": True},
                     result_summary="2 + 2 equals 4.")
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is True
    assert ev["verdict"] == "verified_success"


def test_evidence_present_in_every_receipt():
    tid = _make_task(status="running", state={})
    rec = build_receipt(tid)
    assert rec is not None
    assert "evidence" in rec
    ev = rec["evidence"]
    assert "supports_success_claim" in ev and "verdict" in ev and "signals" in ev


def test_succeeded_with_proof_supports_success():
    tid = _make_task(status="succeeded",
                     state={"provider_reply_observed": True, "executed": True},
                     result_summary="2 + 2 equals 4.")
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is True
    assert ev["verdict"] == "verified_success"


def test_failed_task_does_not_support_success():
    tid = _make_task(status="failed", state={"executed": False})
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is False
    assert ev["verdict"] == "verified_no_success"


def test_succeeded_status_without_any_signal_is_insufficient():
    # A bare "succeeded" with zero completion signals must NOT auto-support a
    # success claim — prevents trusting a status flag alone.
    tid = _make_task(status="succeeded", state={})
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is False
    assert ev["verdict"] == "insufficient_evidence"


def test_running_task_is_insufficient_evidence():
    tid = _make_task(status="running", state={})
    ev = build_receipt(tid)["evidence"]
    assert ev["supports_success_claim"] is False
    assert ev["verdict"] == "insufficient_evidence"
