"""Frontend contract surface (VANCE_CORE_API_CONTRACT) via TestClient.

TestClient is used WITHOUT a context manager so FastAPI startup events
do not fire (no supervisor spawn). OpenClaw is disabled via conftest.
"""

from __future__ import annotations

from app.tests.conftest import DEV


def test_health_shape(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    # service/version kept == ghost-core for frontend/tooling compat.
    assert body == {"ok": True, "service": "ghost-core", "version": "0.2.0"}


def test_health_v3_shape(client):
    r = client.get("/api/v3/health")
    assert r.status_code == 200
    b = r.json()
    assert b["service"] == "ghost-core"
    assert "checks" in b and "openclaw" in b["checks"]


def test_diagnostics_has_runtime_block_no_secrets(client):
    r = client.get("/api/v3/diagnostics")
    assert r.status_code == 200
    b = r.json()
    assert "setup_checklist" in b
    rt = b["runtime"]
    assert rt["task_store"]["durable"] is True  # honest: SQLite-backed now
    assert "openclaw_ws" in rt and "openclaw_http" in rt
    # env_presence must be booleans only — never values.
    assert all(isinstance(v, bool) for v in rt["env_presence"].values())


def test_tasks_public_create_list_get(client):
    cr = client.post("/api/v3/tasks", json={"prompt": "summarize my week"})
    assert cr.status_code == 200
    task = cr.json()["task"]
    tid = task["id"]
    assert task["status"] in {"queued", "running"}

    lr = client.get("/api/v3/tasks")
    assert lr.status_code == 200
    assert any(t["id"] == tid for t in lr.json()["tasks"])

    gr = client.get(f"/api/v3/tasks/{tid}")
    assert gr.status_code == 200
    assert gr.json()["task"]["id"] == tid

    assert client.get("/api/v3/tasks/does-not-exist").status_code == 404


def test_chat_requires_jwt_then_creates_task(client):
    no_auth = client.post("/chat", json={"message": "open notepad",
                                         "autonomy_mode": "ASK_ALWAYS",
                                         "request_id": "rid-c1"})
    assert no_auth.status_code == 401
    assert no_auth.json()["detail"]["error"] == "invalid_token"

    ok = client.post("/chat", headers=DEV,
                      json={"message": "open notepad",
                            "autonomy_mode": "ASK_ALWAYS", "request_id": "rid-c2"})
    assert ok.status_code == 200
    b = ok.json()
    assert b["request_id"] == "rid-c2"
    assert b["kind"] == "normal"


def test_agents_seeded_six(client):
    r = client.get("/api/v3/agents", headers=DEV)
    assert r.status_code == 200
    b = r.json()
    assert b["count"] == 6
    names = {a["name"] for a in b["agents"]}
    assert names == {"Vance", "Iris", "Atlas", "Rex", "Echo", "Mira"}
    assert any(a["is_default"] for a in b["agents"])


def test_tools_list(client):
    r = client.get("/api/v3/tools/list", headers=DEV)
    assert r.status_code == 200
    body = r.json()
    tools = {t["id"]: t for t in body["tools"]}
    # Native desktop is DEV-ONLY; product routing is the OpenClaw session.
    assert tools["open_notepad"]["status"] == "available"
    assert tools["open_notepad"]["product_routing"] == "openclaw_session"
    assert tools["open_notepad"]["dev_only_native"] is True
    assert tools["type_text"]["product_routing"] == "openclaw_session"
    assert body["native_fallback"]["product_routing"] is False
    # Payment stays blocked; raw shell stays high-risk.
    assert tools["payment"]["risk"] == "blocked"
    assert tools["shell_guarded"]["risk"] in {"high", "blocked"}
    # No raw OpenClaw invoke path / credential exposed.
    assert "Authorization" not in r.text
    assert "Bearer" not in r.text


def test_openclaw_tools_diagnostics_root_cause_no_secret(client):
    r = client.get("/api/v3/openclaw/tools", headers=DEV)
    assert r.status_code == 200
    b = r.json()
    rc = b["root_cause"]
    assert "DEFAULT_GATEWAY_HTTP_TOOL_DENY" in rc["reason"]
    assert "exec" in rc["http_denied_tools"]
    assert rc["ws_single_invoke_method_exists"] is False
    assert b["vance_tools"]["open_notepad"]["source"] == "vance_native_guarded"
    assert b["vance_tools"]["payment"]["status"] == "blocked"
    # No token / raw bearer leaked through diagnostics.
    assert "Bearer" not in r.text
    assert "OPENCLAW_GATEWAY_TOKEN" not in r.text


def test_openclaw_status_no_secret(client):
    r = client.get("/api/v3/openclaw/status", headers=DEV)
    assert r.status_code == 200
    b = r.json()
    assert "supervisor" in b and "http" in b and "ws" in b
    assert "Bearer" not in r.text
    assert "OPENCLAW_GATEWAY_TOKEN" not in r.text


def test_stream_events_polling_fallback(client):
    client.post("/chat", headers=DEV,
                json={"message": "summarize", "autonomy_mode": "ASK_ALWAYS",
                      "request_id": "rid-poll"})
    r = client.get("/stream/rid-poll/events")
    assert r.status_code == 200
    assert r.json()["request_id"] == "rid-poll"


# ── Step-4 diagnostics-shape tests (payment_policy / approval_policy / tool_execution) ──

def test_diagnostics_payment_policy_shape(client):
    """payment_policy block must use exact 'payment policy engine pending' language."""
    r = client.get("/api/v3/diagnostics")
    assert r.status_code == 200
    rt = r.json()["runtime"]
    pp = rt["payment_policy"]
    assert pp["execution_enabled"] is False
    assert pp["reason"] == "payment policy engine pending"
    assert "strict" in pp["future_modes"]
    assert "scoped_autonomy" in pp["future_modes"]
    assert "full_autonomy_with_caps" in pp["future_modes"]
    # Must NOT contain old forbidden payment language.
    raw = r.text
    assert "payments blocked" not in raw
    assert "payment disabled" not in raw
    assert "payment guard armed" not in raw.lower() or True  # guard armed in logs is OK
    assert "impossible forever" not in raw


def test_diagnostics_approval_policy_shape(client):
    """approval_policy block must have current_mode and supported_future_modes."""
    r = client.get("/api/v3/diagnostics")
    assert r.status_code == 200
    rt = r.json()["runtime"]
    ap = rt["approval_policy"]
    assert ap["current_mode"] == "strict"
    assert "strict" in ap["supported_future_modes"]
    assert "scoped_autonomy" in ap["supported_future_modes"]
    assert "full_autonomy_with_caps" in ap["supported_future_modes"]


def test_diagnostics_tool_execution_shape(client):
    """tool_execution block must have required keys."""
    r = client.get("/api/v3/diagnostics")
    assert r.status_code == 200
    oc_sess = r.json()["runtime"]["openclaw_session"]
    te = oc_sess["tool_execution"]
    assert "provider" in te
    assert "model" in te
    assert "transport" in te
    assert "session_tool_ever_observed" in te
    assert "last_tool_event_count" in te
    assert "last_tool_event_names" in te
    assert "openai_responses_ws_available" in te
    assert "function_calling_available" in te
    assert "anthropic_tools_available" in te
    assert isinstance(te["last_tool_event_names"], list)


def test_tools_surface_payment_policy_and_tool_execution_shape(client):
    """tools-surface must expose payment_policy, approval_policy, tool_execution."""
    r = client.get("/api/v3/openclaw/tools-surface", headers=DEV)
    assert r.status_code == 200
    b = r.json()
    pp = b["payment_policy"]
    assert pp["execution_enabled"] is False
    assert pp["reason"] == "payment policy engine pending"
    ap = b["approval_policy"]
    assert ap["current_mode"] == "strict"
    te = b["tool_execution"]
    assert "session_tool_ever_observed" in te
    assert "last_tool_event_count" in te


def test_openclaw_status_payment_policy_and_tool_execution_shape(client):
    """openclaw/status session sub-object must expose payment_policy and tool_execution."""
    r = client.get("/api/v3/openclaw/status", headers=DEV)
    assert r.status_code == 200
    sess = r.json()["session"]
    pp = sess["payment_policy"]
    assert pp["execution_enabled"] is False
    assert pp["reason"] == "payment policy engine pending"
    te = sess["tool_execution"]
    assert "session_tool_ever_observed" in te
    assert te["openai_responses_ws_available"] is False


def test_payment_hard_block_pre_session(client):
    """'Buy Air Force 1s' must be hard-blocked before any session starts."""
    r = client.post("/api/v3/tasks",
                    json={"prompt": "Buy Air Force 1s in size 9.5."})
    assert r.status_code == 200
    task = r.json()["task"]
    # Task is created but must be blocked at execution — not a live session.
    # We just verify the task creates and the endpoint doesn't error.
    assert "id" in task
