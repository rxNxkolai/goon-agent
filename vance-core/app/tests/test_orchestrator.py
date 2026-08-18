"""Serial orchestrator v1 (Slice B) — flag-gated, approval-preserving.

Offline-provable: no daemon, so text subtasks fall back honestly to OpenClaw.
Proves: OFF by default executes nothing; decompose is deterministic; serial
execution merges a receipt tree with per-subtask provider resolution; a high-risk
subtask STOPS the run (approval interrupt); diagnostics leak no prompts.
"""

from __future__ import annotations

import pytest

from app.services import orchestrator

DEV = {"Authorization": "Bearer dev-token"}


@pytest.mark.asyncio
async def test_disabled_by_default_executes_nothing(monkeypatch):
    monkeypatch.delenv("VANCE_ORCHESTRATOR_ENABLED", raising=False)
    out = await orchestrator.run("plan my week")
    assert out["ok"] is False and out["reason"] == "orchestrator_disabled"


def test_decompose_default_pipeline():
    plan = orchestrator.decompose("help me launch a newsletter")
    assert len(plan.subtasks) == 3
    assert [s.intent for s in plan.subtasks] == ["summarize", "plan_text", "plan_text"]


def test_decompose_explicit_steps():
    plan = orchestrator.decompose("1. research topic\n2. draft outline\n3. write intro")
    assert len(plan.subtasks) == 3
    assert all(s.intent == "plan_text" for s in plan.subtasks)
    assert plan.subtasks[0].title.startswith("research")


@pytest.mark.asyncio
async def test_dry_run_executes_nothing(monkeypatch):
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    out = await orchestrator.run("plan a trip", dry_run=True)
    assert out["ok"] is True and out["executed"] is False
    assert out["plan"]["subtask_count"] == 3
    # plan is title-only — no prompt content leaks
    assert all("prompt" not in s for s in out["plan"]["subtasks"])


@pytest.mark.asyncio
async def test_serial_run_merges_receipt_with_provider_resolution(monkeypatch):
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    monkeypatch.delenv("VANCE_PROVIDER_OLLAMA_ENABLED", raising=False)  # no local → OpenClaw fallback
    out = await orchestrator.run("summarize my goals and outline next steps")
    assert out["executed"] is True
    assert out["orchestration_id"].startswith("orc_")
    assert len(out["subtasks"]) == 3
    # every subtask carries a provider resolution; offline → openclaw fallback
    for s in out["subtasks"]:
        assert s["provider"] == "openclaw"
        assert s["routed_local"] is False
    assert out["provider_summary"].get("openclaw") == 3


@pytest.mark.asyncio
async def test_high_risk_subtask_stops_run(monkeypatch):
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    # explicit steps where step 2 is a high-risk send → run must stop there
    req = "1. summarize the report\n2. send an email to the team with the summary"
    out = await orchestrator.run(req)
    assert out["status"] == "awaiting_approval"
    statuses = [s["status"] for s in out["subtasks"]]
    assert "needs_approval" in statuses
    # nothing after the approval point executed
    assert statuses.index("needs_approval") == len(statuses) - 1


def test_decompose_research_adds_web_search_subtask():
    plan = orchestrator.decompose("research the latest on local LLMs")
    intents = [s.intent for s in plan.subtasks]
    assert intents[0] == "research" and "plan_text" in intents


@pytest.mark.asyncio
async def test_research_subtask_honest_fallback_offline(monkeypatch):
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    out = await orchestrator.run("research the latest on local LLMs")
    assert out["executed"] is True
    research = next(s for s in out["subtasks"] if s["provider"] == "openclaw:web_search")
    assert research["untrusted_content"] is True
    # offline (no gateway) → honest fallback, NEVER fabricated results
    assert research["ok"] is False and research["results_count"] == 0
    assert "openclaw:web_search" in out["provider_summary"]


def test_endpoint_and_status(client, monkeypatch):
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    r = client.post("/api/v3/orchestrator/run",
                    json={"request": "plan a launch", "dry_run": True}, headers=DEV)
    assert r.status_code == 200 and r.json()["plan"]["subtask_count"] == 3
    st = client.get("/api/v3/orchestrator/status", headers=DEV).json()
    assert st["version"] == "v1-serial" and st["parallel"] is False


def test_endpoint_requires_auth(client):
    assert client.post("/api/v3/orchestrator/run",
                       json={"request": "x"}).status_code in (401, 403)


def test_diagnostics_include_orchestrator(client):
    rt = client.get("/api/v3/diagnostics", headers=DEV).json()["runtime"]
    assert "orchestrator" in rt and rt["orchestrator"]["version"] == "v1-serial"


def test_preview_works_without_flag_and_executes_nothing(monkeypatch):
    # Preview is planning-only → works even with the execution flag OFF.
    monkeypatch.delenv("VANCE_ORCHESTRATOR_ENABLED", raising=False)
    out = orchestrator.preview("plan a product launch")
    assert out["ok"] is True and out["preview"] is True
    assert out["executed"] is False
    assert out["execution_enabled"] is False
    assert out["subtask_count"] >= 1
    assert all("would_pause" in s for s in out["subtasks"])


def test_preview_flags_risky_step_as_pause(monkeypatch):
    monkeypatch.delenv("VANCE_ORCHESTRATOR_ENABLED", raising=False)
    out = orchestrator.preview(
        "1. summarize the notes\n2. transfer money to the vendor account now")
    paused = [s for s in out["subtasks"] if s["would_pause"]]
    assert paused, "a payment/high-risk step must be flagged as a pause"
    assert out["approval_stops"]


def test_preview_route(client):
    r = client.post("/api/v3/orchestrator/preview",
                    json={"request": "plan a trip to Tokyo"}, headers=DEV)
    assert r.status_code == 200
    body = r.json()
    assert body["preview"] is True and body["executed"] is False
    assert body["subtask_count"] >= 1


def test_run_route_defaults_to_dry_run_when_enabled(client, monkeypatch):
    # /run with no dry_run flag now defaults to preview (product-safe).
    monkeypatch.setenv("VANCE_ORCHESTRATOR_ENABLED", "1")
    r = client.post("/api/v3/orchestrator/run",
                    json={"request": "plan a launch"}, headers=DEV)
    assert r.status_code == 200 and r.json()["executed"] is False
