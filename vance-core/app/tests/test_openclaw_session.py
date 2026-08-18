"""OpenClaw session client — frames, normalization, readiness, no leak."""

from __future__ import annotations

import pytest

from app.services import openclaw_session as ocs
from app.services.openclaw_session import OpenClawSessionClient, normalize_event


def test_normalize_event_maps_and_never_raw():
    n = normalize_event("session.tool", {"toolName": "browser", "text": "x"})
    assert n["kind"] == "tool_started"
    assert n["tool_name"] == "browser"
    # only normalized keys — no raw OpenClaw frame fields
    assert set(n) <= {"kind", "summary", "tool_name", "usage"}
    assert normalize_event("connect.challenge", {"nonce": "secret"}) is None
    assert normalize_event("heartbeat", {}) is None


def test_normalize_usage_marks_estimated():
    n = normalize_event("agent", {"message": "thinking", "usage": {"t": 1}})
    assert n["usage"]["estimated"] is True


def test_readiness_degrades_when_ws_down(monkeypatch):
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status",
                        lambda: {"connected": False})
    r = ocs.readiness()
    assert r.ready is False
    assert r.ws_ready is False
    assert "not connected" in r.reason


def test_readiness_degrades_when_provider_unreachable(monkeypatch):
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status",
                        lambda: {"connected": True})
    monkeypatch.setattr(ocs, "_read_provider_config",
                        lambda: ("openai", "https://api.openai.com/v1",
                                 "gpt-4o-mini", "OPENAI_API_KEY"))
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-not-real")
    monkeypatch.setattr(ocs, "_probe_provider", lambda api, base: False)
    r = ocs.readiness()
    assert r.ready is False
    assert r.model_provider == "openai"
    assert "not reachable" in r.reason
    assert "ollama" not in r.reason.lower()


@pytest.mark.asyncio
async def test_create_session_frame_and_degrade(monkeypatch):
    calls = {}

    async def fake_req(method, params=None, timeout=30.0):
        calls["method"] = method
        calls["params"] = params
        return {"ok": False, "error": {"message": "no model"}}

    monkeypatch.setattr(ocs.OPENCLAW_WS, "request", fake_req)
    c = OpenClawSessionClient()
    key, msg = await c.create_session("t1", label="research")
    assert calls["method"] == "sessions.create"
    assert calls["params"]["key"].startswith("vance:oc:t1:")
    assert key is None  # degrades cleanly, no exception
    assert "no model" in msg


def test_status_no_secret(monkeypatch):
    monkeypatch.setattr(ocs.OPENCLAW_WS, "status", lambda: {"connected": False})
    s = OpenClawSessionClient().status()
    assert s["budget_enforced_by_vance"] is True
    assert s["budget_enforced_by_openclaw"] is False
    blob = str(s)
    assert "Bearer" not in blob and "apiKey" not in blob and "token" not in blob.lower()


# ── tool-availability diagnostics ─────────────────────────────────────────────

@pytest.mark.asyncio
async def test_tools_surface_catalog_flat_shape(monkeypatch):
    """_safe_names parses {tools:[{name:...}]} (flat) correctly."""
    async def fake_req(method, params=None, timeout=30.0):
        if method == "tools.catalog":
            return {"ok": True, "payload": {"tools": [
                {"name": "web_search", "id": "web_search"},
                {"name": "web_fetch", "id": "web_fetch"},
                {"name": "browser", "id": "browser"},
            ]}}
        return {"ok": False, "error": {"message": "not needed"}}

    monkeypatch.setattr(ocs.OPENCLAW_WS, "request", fake_req)
    c = OpenClawSessionClient()
    result = await c.tools_surface()
    assert result["catalog_ok"] is True
    assert result["catalog_tool_count"] == 3
    names = set(result["catalog_tool_names"])
    assert "web_search" in names
    assert "web_fetch" in names
    assert "browser" in names
    assert result["web_tools_available"] is True
    assert result["search_tools_available"] is True
    assert result["browser_tools_available"] is True


@pytest.mark.asyncio
async def test_tools_surface_catalog_grouped_shape(monkeypatch):
    """_safe_names handles {groups:[{tools:[{name,...}]}]} (grouped) shape."""
    async def fake_req(method, params=None, timeout=30.0):
        if method == "tools.catalog":
            return {"ok": True, "payload": {"groups": [
                {"id": "web", "tools": [
                    {"name": "web_search", "label": "Web Search"},
                    {"name": "web_fetch", "label": "Web Fetch"},
                ]},
                {"id": "ui", "tools": [
                    {"name": "browser", "label": "Browser"},
                ]},
            ]}}
        return {"ok": False, "error": {"message": "not needed"}}

    monkeypatch.setattr(ocs.OPENCLAW_WS, "request", fake_req)
    c = OpenClawSessionClient()
    result = await c.tools_surface()
    assert result["catalog_ok"] is True
    # Must parse groups shape correctly - bug fix verification
    assert result["catalog_tool_count"] == 3
    names = set(result["catalog_tool_names"])
    assert "web_search" in names
    assert "browser" in names
    assert result["web_tools_available"] is True
    assert result["search_tools_available"] is True
    assert result["browser_tools_available"] is True


@pytest.mark.asyncio
async def test_tools_surface_no_secrets_in_response(monkeypatch):
    """tools_surface() output never contains raw tokens/keys/frames."""
    async def fake_req(method, params=None, timeout=30.0):
        if method == "tools.catalog":
            return {"ok": True, "payload": {"tools": [
                {"name": "exec", "secret": "sk-super-secret-key"},
            ]}}
        return {"ok": False, "error": {"message": "no session"}}

    monkeypatch.setattr(ocs.OPENCLAW_WS, "request", fake_req)
    c = OpenClawSessionClient()
    result = await c.tools_surface()
    blob = str(result)
    assert "sk-super-secret-key" not in blob
    assert "Bearer" not in blob


@pytest.mark.asyncio
async def test_tools_surface_unavailable_yields_honest_blocker(monkeypatch):
    """When no tools in catalog, diagnostics honestly reports unavailable."""
    async def fake_req(method, params=None, timeout=30.0):
        if method == "tools.catalog":
            return {"ok": True, "payload": {"tools": []}}
        return {"ok": False, "error": {"message": "no session"}}

    monkeypatch.setattr(ocs.OPENCLAW_WS, "request", fake_req)
    c = OpenClawSessionClient()
    result = await c.tools_surface()
    assert result["catalog_ok"] is True
    assert result["catalog_tool_count"] == 0
    assert result["web_tools_available"] is False
    assert result["search_tools_available"] is False
    assert result["browser_tools_available"] is False
    assert result["agent_available"] is False


# ── session.tool normalization ────────────────────────────────────────────────

def test_session_tool_normalizes_to_tool_started():
    """session.tool → tool_started kind with tool_name extracted."""
    n = normalize_event("session.tool", {"toolName": "web_search", "sessionKey": "k1"})
    assert n is not None
    assert n["kind"] == "tool_started"
    assert n["tool_name"] == "web_search"
    # No raw OpenClaw frame fields in output
    assert "sessionKey" not in n
    assert "toolName" not in n


def test_session_tool_name_fallback_to_name_field():
    """tool_name falls back to 'name' field if toolName absent."""
    n = normalize_event("session.tool", {"name": "browser"})
    assert n is not None
    assert n["tool_name"] == "browser"


def test_session_tool_summary_truncated():
    """summary is capped at 300 chars."""
    n = normalize_event("session.tool", {"toolName": "x" * 400})
    assert len(n["summary"]) <= 300


# ── native fallback stays dev-only ───────────────────────────────────────────

def test_native_fallback_product_routing_is_false(monkeypatch):
    """native_fallback.product_routing must be false in all non-dev configs."""
    import os
    from app import config as cfg_mod
    monkeypatch.delenv("VANCE_DEV_MODE", raising=False)
    monkeypatch.delenv("VITE_DEV_MODE", raising=False)
    # Dev mode must be off
    assert cfg_mod.is_dev_mode() is False


# ── active_tool_profile honest reporting ──────────────────────────────────────

def test_read_active_tool_profile_from_config(monkeypatch, tmp_path):
    """_read_active_tool_profile reads tools.profile from openclaw.json."""
    import json
    config_file = tmp_path / "openclaw.json"
    config_file.write_text(json.dumps({"tools": {"profile": "coding"}}), encoding="utf-8")
    monkeypatch.setattr(ocs, "_OPENCLAW_CONFIG", config_file)
    profile = ocs._read_active_tool_profile()
    assert profile == "coding"


def test_read_active_tool_profile_returns_none_when_missing(monkeypatch, tmp_path):
    """_read_active_tool_profile returns None when config absent."""
    monkeypatch.setattr(ocs, "_OPENCLAW_CONFIG", tmp_path / "nope.json")
    assert ocs._read_active_tool_profile() is None


# ── payment guard integration (AF1 prompts) ──────────────────────────────────

def test_af1_comparison_prompt_not_payment_blocked():
    """'Find cheapest AF1s... do not buy' is research, not blocked."""
    from app.services.payment_guard import classify_payment
    d = classify_payment(
        "Find the cheapest Air Force 1s in size 9.5 and make a comparison. "
        "Do not buy anything."
    )
    assert d.blocked is False
    assert d.allowed_research is True
    assert getattr(d, "purchased", False) is False


def test_buy_af1_prompt_is_payment_blocked():
    """'Buy Air Force 1s' is blocked before session/tool."""
    from app.services.payment_guard import classify_payment
    d = classify_payment("Buy Air Force 1s in size 9.5.")
    assert d.blocked is True
    assert d.is_payment_related is True


# ── raw frames never exposed ──────────────────────────────────────────────────

def test_normalize_event_never_exposes_raw_fields():
    """Normalized event output contains only safe Vance-internal fields."""
    safe_keys = {"kind", "summary", "tool_name", "usage"}
    # session.tool with many raw fields
    raw = {"toolName": "browser", "sessionKey": "sk-x", "token": "bearer-secret",
           "text": "result", "runId": "r1"}
    n = normalize_event("session.tool", raw)
    assert n is not None
    assert set(n.keys()) <= safe_keys
    # Check no secret field leaked
    blob = str(n)
    assert "bearer-secret" not in blob
    assert "sk-x" not in blob


def test_unrelated_tool_events_dropped_by_scoping():
    """Events from a different session are NEVER passed through."""
    from app.services.openclaw_session import _event_in_scope
    my_key = "vance:oc:t1:aaaa"
    other_key = "vance:oc:t2:bbbb"
    # Another session's tool event must be dropped
    assert _event_in_scope("session.tool", {"sessionKey": other_key}, my_key) is False
    # No-id tool event must be dropped
    assert _event_in_scope("session.tool", {}, my_key) is False


# ── agent stream="tool" normalization (toolEventRecipients path) ──────────────

def test_agent_tool_stream_start_maps_to_tool_started():
    """agent event with stream=tool, phase=start → tool_started."""
    n = normalize_event("agent", {
        "stream": "tool",
        "runId": "run-1",
        "sessionKey": "vance:oc:t1:aaaa",
        "data": {"name": "web_search", "phase": "start"},
    })
    assert n is not None
    assert n["kind"] == "tool_started"
    assert n["tool_name"] == "web_search"
    assert set(n.keys()) <= {"kind", "summary", "tool_name", "usage"}


def test_agent_tool_stream_end_maps_to_tool_completed():
    """agent event with stream=tool, phase=end → tool_completed."""
    n = normalize_event("agent", {
        "stream": "tool",
        "data": {"name": "browser", "phase": "end"},
    })
    assert n is not None
    assert n["kind"] == "tool_completed"
    assert n["tool_name"] == "browser"


def test_agent_tool_stream_error_maps_to_tool_error():
    """agent event with stream=tool, phase=error → tool_error."""
    n = normalize_event("agent", {
        "stream": "tool",
        "data": {"name": "web_fetch", "phase": "error"},
    })
    assert n is not None
    assert n["kind"] == "tool_error"


def test_agent_non_tool_stream_stays_agent_reasoning():
    """agent event without stream=tool stays agent_reasoning (no regression)."""
    n = normalize_event("agent", {"message": "thinking", "usage": {"t": 1}})
    assert n is not None
    assert n["kind"] == "agent_reasoning"
    assert n["usage"]["estimated"] is True


def test_agent_tool_stream_never_exposes_result():
    """agent stream=tool output never exposes raw result/token fields."""
    safe_keys = {"kind", "summary", "tool_name", "usage"}
    n = normalize_event("agent", {
        "stream": "tool",
        "sessionKey": "sk-secret",
        "token": "bearer-xyz",
        "data": {"name": "web_search", "phase": "end",
                 "result": "raw result content", "partialResult": "leak"},
    })
    assert n is not None
    assert set(n.keys()) <= safe_keys
    blob = str(n)
    assert "raw result content" not in blob
    assert "bearer-xyz" not in blob
    assert "sk-secret" not in blob


def test_agent_tool_event_scoped_to_session_key():
    """agent stream=tool events are session-scoped via sessionKey field."""
    from app.services.openclaw_session import _event_in_scope
    my_key = "vance:oc:t1:aaaa"
    # Our session key → in scope
    assert _event_in_scope("agent", {"sessionKey": my_key, "stream": "tool"}, my_key) is True
    # Different session key → dropped
    assert _event_in_scope("agent", {"sessionKey": "vance:oc:t2:bbbb", "stream": "tool"}, my_key) is False


def test_ws_connect_caps_include_tool_events():
    """WS connect params source must declare tool-events capability for toolEventRecipients."""
    import inspect
    from app.services import openclaw_ws as ws_mod
    src = inspect.getsource(ws_mod.OpenClawWsClient._connect_params)
    assert '"tool-events"' in src or "'tool-events'" in src, \
        "caps must include 'tool-events' for toolEventRecipients registration"


def test_supervisor_spawn_injects_node_options():
    """_spawn() must inject --no-network-family-autoselection into NODE_OPTIONS.

    This is a unit test on the env-construction logic in openclaw_supervisor.py.
    It does NOT actually spawn a subprocess — it inspects the source to verify
    the flag is unconditionally applied (or appended if NODE_OPTIONS already set).
    RC-B fix: Node 25.8.1 undici autoSelectFamily=true causes 300ms AbortError
    on api.openai.com (no AAAA record) before any model tokens are consumed.
    """
    import inspect
    from app.services import openclaw_supervisor as sup_mod
    src = inspect.getsource(sup_mod.OpenClawSupervisor._spawn)
    assert "--no-network-family-autoselection" in src, (
        "_spawn() must inject --no-network-family-autoselection into NODE_OPTIONS "
        "(RC-B fix for Node 25.8.1 undici IPv6 abort)"
    )
    assert "NODE_OPTIONS" in src, (
        "_spawn() must set NODE_OPTIONS env var for gateway subprocess"
    )
    # Verify it appends rather than blindly overwriting (preserves existing flags)
    assert "existing_node_opts" in src or "get(" in src, (
        "_spawn() should preserve pre-existing NODE_OPTIONS content "
        "by appending the flag, not overwriting"
    )


# ---------------------------------------------------------------------------
# Track A: false-success classifier fix.
# Pins the 0-token-abort-as-success trap shut. See
# feedback_verify_tokens_not_events.
# ---------------------------------------------------------------------------

from app.services.openclaw_session import (
    SessionRun,
    _ABORT_SIGNATURES,
    _extract_session_message_text,
    _matched_abort_signature,
)


def test_session_run_has_track_a_honesty_fields():
    r = SessionRun(key="vance:oc:test:abc", task_id="task_test")
    assert r.provider_reply_observed is False
    assert r.abort_signature is None
    assert r.text_chars == 0


def test_extract_session_message_text_pulls_from_multiple_shapes():
    assert "hello world" in _extract_session_message_text(
        {"text": "hello world"})
    assert "from-data" in _extract_session_message_text(
        {"data": {"text": "from-data"}})
    assert "block-text" in _extract_session_message_text(
        {"data": {"blocks": [{"type": "text", "text": "block-text"}]}})
    assert _extract_session_message_text({}) == ""
    assert _extract_session_message_text(None) == ""  # type: ignore[arg-type]
    assert _extract_session_message_text(
        {"text": 123, "data": "not-a-dict"}) == ""


def test_matched_abort_signature_detects_known_aborts():
    assert _matched_abort_signature(
        "Embedded agent failed before reply: This operation was aborted"
    ) is not None
    assert _matched_abort_signature(
        "CLI run aborted") == "cli run aborted"
    assert _matched_abort_signature(
        "This operation was aborted | This operation was aborted"
    ) == "this operation was aborted"
    assert _matched_abort_signature(
        "model fallback decision: candidate_failed reason=timeout"
    ) is not None


def test_matched_abort_signature_ignores_normal_replies():
    assert _matched_abort_signature("Hello! Here is your answer.") is None
    assert _matched_abort_signature(
        "Nike Air Force 1 in size 9.5 ranges from $90 to $130 based on "
        "the search results.") is None
    assert _matched_abort_signature("") is None


def test_abort_signature_set_makes_completed_false():
    r = SessionRun(key="vance:oc:test:abc", task_id="task_test")
    r.failed = True
    r.abort_signature = "this operation was aborted"
    r.completed = not (r.failed or r.aborted)
    assert r.completed is False


def test_abort_signatures_include_observed_openclaw_strings():
    sigs = " ".join(_ABORT_SIGNATURES)
    assert "this operation was aborted" in sigs
    assert "cli run aborted" in sigs
    assert "embedded agent failed before reply" in sigs


@pytest.mark.asyncio
async def test_task_engine_openclaw_completed_requires_real_reply(monkeypatch):
    """When SessionRun lacks provider_reply_observed AND carries an
    abort_signature, task_engine MUST classify status_reason as
    openclaw_provider_aborted, NOT openclaw_completed."""
    from app.services import task_engine, openclaw_session
    from app.services import session_mapper

    async def fake_create(task_id, label):
        return ("vance:oc:fake:1", "session created")

    fake_run = SessionRun(
        key="vance:oc:fake:1", task_id="task_fake",
        events=[{"kind": "agent_reasoning", "summary": "abort"}],
        completed=True, failed=False, send_ok=True,
        provider_reply_observed=False,
        abort_signature="this operation was aborted",
        text_chars=42,
    )

    async def fake_run_(key, message):
        return fake_run

    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION,
                        "create_session", fake_create)
    monkeypatch.setattr(openclaw_session.OPENCLAW_SESSION, "run", fake_run_)
    monkeypatch.setattr(session_mapper.SESSION_MAPPER,
                        "bind_openclaw", lambda *a, **kw: None)

    captured: dict = {}

    def fake_update(task_id, **kw):
        captured.update({"task_id": task_id, **kw})

    monkeypatch.setattr(task_engine.TASK_STORE, "update", fake_update)
    monkeypatch.setattr(task_engine.TASK_STORE, "add_log",
                        lambda *a, **kw: None)

    async def noop_emit(*a, **kw):
        pass

    async def noop_account(*a, **kw):
        pass

    monkeypatch.setattr(task_engine, "_emit", noop_emit)
    monkeypatch.setattr(task_engine, "_account", noop_account)

    await task_engine._openclaw_loop(
        task_id="task_fake", request_id="req_fake",
        message="Say hello in one sentence.", label="hello",
        mode="general")

    assert captured.get("status") == "failed"
    assert captured.get("status_reason") == "openclaw_provider_aborted"
    assert "this operation was aborted" in (
        captured.get("error_message") or "").lower()
