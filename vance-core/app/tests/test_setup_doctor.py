"""Setup-doctor tests — read-only readiness aggregation, honest shape."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.services.setup_doctor import run_doctor


def test_run_doctor_shape():
    r = run_doctor()
    assert r["overall"] in ("pass", "warn", "fail")
    assert set(r["summary"].keys()) == {"pass", "warn", "fail", "total"}
    assert isinstance(r["ready_for_chat"], bool)
    assert isinstance(r["checks"], list) and len(r["checks"]) >= 5
    for c in r["checks"]:
        assert set(c.keys()) == {"name", "status", "detail", "fix"}
        assert c["status"] in ("pass", "warn", "fail")


def test_doctor_always_reports_payment_hardblock_pass():
    r = run_doctor()
    pay = [c for c in r["checks"] if "Payment" in c["name"]]
    assert pay and pay[0]["status"] == "pass"


def test_doctor_summary_counts_consistent():
    r = run_doctor()
    s = r["summary"]
    assert s["pass"] + s["warn"] + s["fail"] == s["total"]
    assert s["total"] == len(r["checks"])


def test_doctor_endpoint_public():
    client = TestClient(app)
    resp = client.get("/api/v3/doctor")  # no auth — PUBLIC like /health
    assert resp.status_code == 200
    body = resp.json()
    assert "overall" in body and "checks" in body


def test_doctor_never_leaks_secrets():
    # Env checks are presence-only; detail strings must not contain key-like
    # values. We assert no long token-ish substrings leak into details.
    r = run_doctor()
    blob = " ".join(c["detail"] for c in r["checks"])
    assert "sk-" not in blob
    assert "Bearer " not in blob
