"""Product readiness checklist — grouped, honest, secret-free."""

from __future__ import annotations

from app.services import readiness


def test_run_readiness_shape():
    r = readiness.run_readiness()
    assert r["overall"] in ("ready", "warn", "blocked")
    assert set(r["summary"]) == {"ready", "warn", "blocked", "total"}
    assert r["summary"]["total"] == len(r["items"])
    assert isinstance(r["demoable"], bool)
    for it in r["items"]:
        assert it["status"] in ("ready", "warn", "blocked")
        assert it["category"] in ("core", "intelligence", "product", "interfaces")
        assert "hint" in it and "detail" in it


def test_key_invariants_are_ready():
    items = {i["key"]: i for i in readiness.run_readiness()["items"]}
    assert items["payment_guard"]["status"] == "ready"
    assert items["draft_email"]["status"] == "ready"       # draft-first present
    assert items["vance_mode"]["status"] == "ready"
    assert items["receipts"]["status"] in ("ready", "warn")


def test_optional_capabilities_warn_by_default():
    items = {i["key"]: i for i in readiness.run_readiness()["items"]}
    # local/eco + orchestrator + recall are OFF by default → warn with a hint
    assert items["local_eco"]["status"] == "warn" and items["local_eco"]["hint"]
    assert items["orchestrator"]["status"] == "warn"
    assert items["memory_recall"]["status"] == "warn"


def test_readiness_is_secret_free():
    import json
    blob = json.dumps(readiness.run_readiness()).lower()
    assert "sk-" not in blob and "bearer " not in blob


def test_readiness_endpoint(client):
    r = client.get("/api/v3/readiness")  # public like /doctor
    assert r.status_code == 200
    body = r.json()
    assert "items" in body and body["categories"] == ["core", "intelligence", "product", "interfaces"]
