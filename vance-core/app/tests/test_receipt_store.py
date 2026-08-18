"""Durable receipt store (SQLite) tests — uses a tmp DB, not the real one."""

from __future__ import annotations

import time

from app.services.receipt_store import ReceiptStore


def _store(tmp_path):
    return ReceiptStore(db_path=tmp_path / "receipts_test.db")


def test_init_creates_db_and_reports_ok(tmp_path):
    s = _store(tmp_path)
    st = s.status()
    assert st["ok"] is True
    assert st["durable"] is True
    assert st["backend"] == "sqlite"
    assert st["total"] == 0


def test_save_and_get_roundtrip(tmp_path):
    s = _store(tmp_path)
    receipt = {"task_id": "task_abc", "created_at": time.time(),
               "final_status": "succeeded",
               "result_summary": "2 + 2 equals 4.",
               "durable": False}
    assert s.save(receipt) is True
    got = s.get("task_abc")
    assert got is not None
    assert got["task_id"] == "task_abc"
    assert got["result_summary"] == "2 + 2 equals 4."
    # The durable store marks retrieved receipts durable=True (honest).
    assert got["durable"] is True
    assert s.count() == 1


def test_save_upsert_overwrites(tmp_path):
    s = _store(tmp_path)
    s.save({"task_id": "t1", "created_at": 1.0, "final_status": "running"})
    s.save({"task_id": "t1", "created_at": 1.0, "final_status": "succeeded"})
    assert s.count() == 1
    assert s.get("t1")["final_status"] == "succeeded"


def test_save_without_task_id_is_rejected(tmp_path):
    s = _store(tmp_path)
    assert s.save({"final_status": "succeeded"}) is False
    assert s.count() == 0


def test_get_unknown_returns_none(tmp_path):
    s = _store(tmp_path)
    assert s.get("nope") is None


def test_survives_reopen(tmp_path):
    db = tmp_path / "receipts_persist.db"
    s1 = ReceiptStore(db_path=db)
    s1.save({"task_id": "persist1", "created_at": 2.0, "final_status": "succeeded"})
    # Re-open a fresh store on the same file — data persists (durability).
    s2 = ReceiptStore(db_path=db)
    got = s2.get("persist1")
    assert got is not None
    assert got["final_status"] == "succeeded"
    assert s2.count() == 1
