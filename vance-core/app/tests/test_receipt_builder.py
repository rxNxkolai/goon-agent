"""Receipt builder unit tests — derives from real TaskStore/CostTracker."""

from __future__ import annotations

from app.schemas.tasks import BackendTask
from app.services.cost_tracker import COST_TRACKER
from app.services.receipt_builder import build_receipt, status
from app.services.task_store import TASK_STORE


def _seed_task(prompt: str = "hello, world?") -> BackendTask:
    task = BackendTask(title=prompt[:40], user_prompt=prompt,
                       metadata_json={"project_id": "personal",
                                      "autonomy_mode": "ASK_ALWAYS",
                                      "user_id": "dev-user-id"})
    TASK_STORE.create(task)
    return task


def test_receipt_for_unknown_task_returns_none():
    assert build_receipt("task_does_not_exist") is None


def test_receipt_derives_request_fields():
    task = _seed_task("test prompt")
    r = build_receipt(task.id)
    assert r is not None
    assert r["task_id"] == task.id
    assert r["request"]["goal"] == "test prompt"
    assert r["request"]["project_id"] == "personal"
    assert r["request"]["autonomy_mode"] == "ASK_ALWAYS"
    assert r["schema_version"] == 1
    assert r["durable"] is False  # honest — not yet SQLite-backed
    assert r["tokens_and_cost"]["estimated"] is True


def test_receipt_includes_cost_when_recorded():
    task = _seed_task("cost check")
    COST_TRACKER.record(task_id=task.id, agent_id="atlas", tier="T1",
                        reason="test_call", in_tokens=10, out_tokens=20)
    r = build_receipt(task.id)
    assert r is not None
    assert r["tokens_and_cost"]["calls"] >= 1
    assert r["tokens_and_cost"]["total_tokens_estimated"] >= 30
    assert r["tokens_and_cost"]["estimated_cost_usd"] >= 0.0


def test_receipt_mines_blocked_actions_from_logs():
    task = _seed_task("blocked check")
    TASK_STORE.add_log(task.id, "warn", "payment_blocked: hard-block fired")
    r = build_receipt(task.id)
    assert r is not None
    assert any("blocked" in str(b.get("message", "")).lower() for b in r["blocked"])


def test_receipt_status_is_honest():
    s = status()
    assert s["ok"] is True
    assert s["durable"] is False
    assert "TASK_STORE" in s["derived_from"]
    assert "COST_TRACKER" in s["derived_from"]
