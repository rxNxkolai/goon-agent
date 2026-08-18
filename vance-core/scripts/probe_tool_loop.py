"""Diagnostic probe (NOT shipped): create ONE real OpenClaw session via
Vance Core and send a web-search prompt. Capture ALL raw OC event frames,
session.tool presence, effective tool list, and sessions.create/send exact
params — evidence-only, no fixes.

Usage (Vance Core must be running on :5199):
    set VANCE_PROBE_TOKEN=dev-token
    python scripts/probe_tool_loop.py

Or self-bootstrap like probe_device_auth.py (bootstraps its own WS
connection instead of going through the HTTP API):
    set PROBE_VIA=ws   # default: http

The script does NOT boot Vance Core itself. It either:
  (a) [http mode] calls Vance's own REST endpoints (requires running Core)
  (b) [ws mode]  directly boots the OC session client stack (no REST needed)

Both modes capture the same evidence. HTTP mode is simpler and more
representative of the production path.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

# ── Bootstrap the vance-core Python path ──────────────────────────────────────
_VANCE_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_VANCE_ROOT))

PROBE_TOKEN = os.environ.get("VANCE_PROBE_TOKEN", "dev-token")
VANCE_BASE = os.environ.get("VANCE_PROBE_URL", "http://127.0.0.1:5199")
PROBE_VIA = os.environ.get("PROBE_VIA", "http").lower()

WEB_PROMPT = (
    "Search the web for Nike Air Force 1 size 9.5 and summarize "
    "the first useful result."
)

_REDACT = re.compile(
    r'(?i)(key|token|secret|bearer|auth|password|apikey)\s*[:=]\s*[\w\-\.]{8,}')


def _redact(s: str) -> str:
    return _REDACT.sub(r'\1=<redacted>', s)


def _json_get(url: str, token: str) -> dict:
    req = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/json"},
        method="GET")
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        return {"_http_error": e.code, "_body": body[:500]}
    except Exception as exc:
        return {"_exc": type(exc).__name__, "_msg": str(exc)}


def _json_post(url: str, token: str, body: dict) -> dict:
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Authorization": f"Bearer {token}",
                 "Content-Type": "application/json",
                 "Accept": "application/json"},
        method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body_bytes = e.read().decode("utf-8", errors="replace")
        return {"_http_error": e.code, "_body": body_bytes[:500]}
    except Exception as exc:
        return {"_exc": type(exc).__name__, "_msg": str(exc)}


# ─────────────────────────── HTTP mode ───────────────────────────────────────

def probe_via_http() -> None:
    print("=" * 70)
    print("PROBE MODE: HTTP (talking to running Vance Core)")
    print(f"  base_url : {VANCE_BASE}")
    print(f"  token    : {PROBE_TOKEN[:4]}***")
    print("=" * 70)

    # 1. Diagnostics baseline
    print("\n[1] GET /api/v3/openclaw/status")
    status = _json_get(f"{VANCE_BASE}/api/v3/openclaw/status", PROBE_TOKEN)
    sess = status.get("session", {})
    print(f"  session.agent_loop_ready  : {sess.get('agent_loop_ready')}")
    print(f"  session.ws_ready          : {sess.get('ws_ready')}")
    print(f"  session.provider          : {sess.get('configured_provider')}")
    print(f"  session.model             : {sess.get('selected_model')}")
    print(f"  session.api_key_present   : {sess.get('api_key_present')}")
    print(f"  session.last_create_error : {sess.get('last_session_create_error')}")
    da = status.get("device_auth_summary", {})
    print(f"  device_auth.has_opwrite   : {da.get('has_operator_write')}")

    print("\n[2] GET /api/v3/openclaw/tools-surface (global catalog, no session)")
    surf = _json_get(f"{VANCE_BASE}/api/v3/openclaw/tools-surface", PROBE_TOKEN)
    print(f"  catalog_ok           : {surf.get('catalog_ok')}")
    print(f"  catalog_tool_count   : {surf.get('catalog_tool_count')}")
    print(f"  agent_available      : {surf.get('agent_available')}")
    print(f"  web_tools_available  : {surf.get('web_tools_available')}")
    print(f"  search_tools_avail   : {surf.get('search_tools_available')}")
    print(f"  browser_tools_avail  : {surf.get('browser_tools_available')}")
    print(f"  catalog_tool_names   : {surf.get('catalog_tool_names', [])}")

    # 2. Send via the task endpoint — this is how Vance actually calls OC
    # We can observe the exact sessions.create + send from the last_session_run.
    print("\n[3] POST /api/v3/tasks  (web-search prompt -> Vance task -> OC session)")
    task_body = {
        "prompt": WEB_PROMPT,
        "mode": "agent",
        "label": "probe-tool-loop",
    }
    print(f"  task body (exact): {json.dumps(task_body)}")
    t_start = time.time()
    task_res = _json_post(f"{VANCE_BASE}/api/v3/tasks", PROBE_TOKEN, task_body)
    t_elapsed = time.time() - t_start
    print(f"  response ({t_elapsed:.1f}s): {_redact(json.dumps(task_res, indent=2)[:2000])}")

    task_id = task_res.get("task_id") or task_res.get("id")

    # 3. Wait for task to finish (poll up to 90s)
    task_result: dict = {}
    if task_id:
        print(f"\n[4] Polling task {task_id} until done (max 90s)...")
        deadline = time.time() + 90
        while time.time() < deadline:
            r = _json_get(f"{VANCE_BASE}/api/v3/tasks/{task_id}", PROBE_TOKEN)
            st = r.get("status") or r.get("state")
            print(f"  status={st}", end="\r")
            if st in {"completed", "done", "failed", "error", "aborted", "cancelled"}:
                task_result = r
                print(f"  status={st} (final)")
                break
            time.sleep(2)
        else:
            print("  TIMEOUT waiting for task")
    else:
        print("  (no task_id in response — possibly streamed or different shape)")

    # Print events
    events = task_result.get("events") or task_result.get("event_log") or []
    print(f"\n[5] Task events captured: {len(events)}")
    for ev in events[:30]:
        print(f"  {ev}")

    # 4. Re-read diagnostics AFTER the run — last_session_run has create/send params
    print("\n[6] GET /api/v3/openclaw/status  (POST-RUN — last_session_run snapshot)")
    status2 = _json_get(f"{VANCE_BASE}/api/v3/openclaw/status", PROBE_TOKEN)
    sess2 = status2.get("session", {})
    lsr = sess2.get("last_session_run") or {}
    print(f"  last_session_run.events              : {lsr.get('events')}")
    print(f"  last_session_run.send_ok             : {lsr.get('send_ok')}")
    print(f"  last_session_run.completed           : {lsr.get('completed')}")
    print(f"  last_session_run.failed              : {lsr.get('failed')}")
    print(f"  last_session_run.aborted             : {lsr.get('aborted')}")
    print(f"  last_session_run.error               : {lsr.get('error')}")
    print(f"  last_session_run.observed_event_names: {lsr.get('observed_event_names')}")
    print(f"  last_session_run.scoped_any          : {lsr.get('scoped_any')}")

    # 5. GET /api/v3/openclaw/tools to check catalog count
    print("\n[7] GET /api/v3/openclaw/tools  (existing route, catalog count)")
    tools_old = _json_get(f"{VANCE_BASE}/api/v3/openclaw/tools", PROBE_TOKEN)
    oc_ws = tools_old.get("openclaw_ws", {})
    print(f"  ws.catalog_count  : {oc_ws.get('catalog_count')}")
    print(f"  ws.catalog_sample : {oc_ws.get('catalog_sample')}")

    # 6. tools-surface POST-RUN (last_tool_event_names now populated)
    print("\n[8] GET /api/v3/openclaw/tools-surface  (POST-RUN: session_tool_ever_observed)")
    surf2 = _json_get(f"{VANCE_BASE}/api/v3/openclaw/tools-surface", PROBE_TOKEN)
    print(f"  session_tool_ever_observed: {surf2.get('session_tool_ever_observed')}")
    print(f"  last_tool_event_names     : {surf2.get('last_tool_event_names')}")
    print(f"  last_tool_event_count     : {surf2.get('last_tool_event_count')}")
    print(f"  last_tool_error           : {surf2.get('last_tool_error')}")

    # 7. Gateway log evidence
    print("\n[9] Gateway log decisive lines (tool/profile/agent/web_search/browser):")
    gw_lines = surf2.get("gateway_log_tool_lines") or []
    if gw_lines:
        for line in gw_lines[:40]:
            print(f"  LOG> {_redact(line)}")
    else:
        print("  (no matching lines or log not yet written)")

    print("\n" + "=" * 70)
    print("SUMMARY")
    print("=" * 70)
    print(f"  WS catalog count        : {surf.get('catalog_tool_count')}")
    print(f"  web_tools in catalog    : {surf.get('web_tools_available')}")
    print(f"  search_tools in catalog : {surf.get('search_tools_available')}")
    print(f"  session.tool seen       : {surf2.get('session_tool_ever_observed')}")
    print(f"  observed events         : {lsr.get('observed_event_names')}")
    print(f"  send_ok                 : {lsr.get('send_ok')}")
    print(f"  run error               : {lsr.get('error')}")
    print()


# ─────────────────────────── WS mode ─────────────────────────────────────────

async def probe_via_ws() -> None:
    """Self-contained: boots the OC session stack directly (no HTTP API
    needed). Uses the same create/send path as the real task_engine.
    Requires OPENCLAW_GATEWAY_TOKEN and VANCE_DEVICE_STORE (auto-temp).
    """
    print("=" * 70)
    print("PROBE MODE: WS (direct OC session stack)")
    print("=" * 70)

    # Set up isolated device store so we don't corrupt prod pairing
    os.environ.setdefault("VANCE_DISABLE_OPENCLAW", "0")
    os.environ["VANCE_DEVICE_STORE"] = os.path.join(
        tempfile.gettempdir(), f"probe-tl-{os.getpid()}.json")

    # Load env (API keys etc.)
    from app.config import load_env
    loaded = load_env()
    print(f"  env file loaded: {loaded}")

    from app.services.openclaw_ws import OPENCLAW_WS
    from app.services.openclaw_supervisor import SUPERVISOR
    from app.services.openclaw_session import OPENCLAW_SESSION, readiness

    print(f"  gateway base_url: {SUPERVISOR.base_url}")

    # Connect WS
    print("\n[1] Starting WS client...")
    await OPENCLAW_WS.start()
    # Give it up to 60s to connect (bootstrap pairing can be slow)
    deadline = time.time() + 60
    while not OPENCLAW_WS._connected.is_set() and time.time() < deadline:
        await asyncio.sleep(1)
        print(f"  ws state={OPENCLAW_WS.state}", end="\r")
    print(f"\n  ws state={OPENCLAW_WS.state} connected={OPENCLAW_WS._connected.is_set()}")

    # Readiness check
    r = readiness()
    print(f"\n[2] Agent loop readiness:")
    print(f"  ready           : {r.ready}")
    print(f"  ws_ready        : {r.ws_ready}")
    print(f"  model_provider  : {r.model_provider}")
    print(f"  model_name      : {r.model_name}")
    print(f"  key_env_var     : {r.key_env_var}")
    print(f"  key_present     : {r.key_present}")
    print(f"  provider_reachable: {r.provider_reachable}")
    print(f"  reason          : {r.reason}")

    # tools.catalog (global)
    print("\n[3] tools.catalog (global):")
    cat = await OPENCLAW_WS.request("tools.catalog", {}, timeout=10.0)
    cat_ok = cat.get("ok")
    cat_payload = cat.get("payload") or {}
    cat_tools: list[str] = []
    for k in ("tools", "catalog", "items"):
        v = cat_payload.get(k)
        if isinstance(v, list):
            for item in v:
                n = item if isinstance(item, str) else (
                    item.get("name") or item.get("id") or "")
                if n:
                    cat_tools.append(n)
            break
    print(f"  ok     : {cat_ok}")
    print(f"  count  : {len(cat_tools)}")
    print(f"  names  : {sorted(set(cat_tools))[:40]}")

    if not r.ready:
        print(f"\n[ABORT] agent loop not ready: {r.reason}")
        await OPENCLAW_WS.stop()
        return

    # sessions.create — capture EXACT params
    rand = uuid.uuid4().hex[:8]
    task_id = f"probe-{rand}"
    key = f"vance:oc:{task_id}:{rand}"
    label = f"probe-tool-loop-{task_id}-{rand}"[:80]
    create_params: dict = {"key": key, "label": label}
    print(f"\n[4] sessions.create — EXACT params sent:")
    print(f"  {json.dumps(create_params)}")
    create_res = await OPENCLAW_WS.request("sessions.create", create_params, timeout=15.0)
    print(f"  response: ok={create_res.get('ok')} "
          f"payload_keys={list((create_res.get('payload') or {}).keys())}")
    if not create_res.get("ok"):
        err = (create_res.get("error") or {}).get("message", "?")
        print(f"  ERROR: {err}")
        await OPENCLAW_WS.stop()
        return

    # Resolve canonical keys
    accept_ids: set[str] = {key}
    cpl = create_res.get("payload") or {}
    for f in ("key", "sessionKey", "sessionId", "canonicalKey"):
        v = cpl.get(f)
        if isinstance(v, str) and v:
            accept_ids.add(v)
    print(f"  accept_ids: {accept_ids}")

    # tools.effective for this session
    print(f"\n[5] tools.effective {{sessionKey: {key!r}}} — EXACT params:")
    eff_params = {"sessionKey": key}
    print(f"  {json.dumps(eff_params)}")
    eff_res = await OPENCLAW_WS.request("tools.effective", eff_params, timeout=10.0)
    eff_ok = eff_res.get("ok")
    eff_payload = eff_res.get("payload") or {}
    eff_tools: list[str] = []
    groups = eff_payload.get("groups")
    if isinstance(groups, list):
        for g in groups:
            if isinstance(g, dict):
                for item in (g.get("tools") or g.get("items") or []):
                    n = item if isinstance(item, str) else (
                        item.get("name") or item.get("id") or "")
                    if n:
                        eff_tools.append(n)
    else:
        for k_ in ("tools", "items", "effective"):
            v_ = eff_payload.get(k_)
            if isinstance(v_, list):
                for item in v_:
                    n = item if isinstance(item, str) else (
                        item.get("name") or item.get("id") or "")
                    if n:
                        eff_tools.append(n)
                break
    print(f"  ok     : {eff_ok}")
    if not eff_ok:
        print(f"  error  : {(eff_res.get('error') or {}).get('message')}")
    print(f"  count  : {len(eff_tools)}")
    print(f"  names  : {sorted(set(eff_tools))[:40]}")

    # Subscribe to events
    sub = await OPENCLAW_WS.request("sessions.messages.subscribe", {"key": key}, timeout=10.0)
    print(f"\n[6] sessions.messages.subscribe: ok={sub.get('ok')}")

    # Collect raw frames
    raw_frames: list[tuple[str, dict]] = []

    def _handler(ev: str, payload: dict) -> None:
        raw_frames.append((ev, dict(payload)))

    OPENCLAW_WS.on_event(_handler)

    # sessions.send — EXACT params
    send_params: dict = {
        "key": key,
        "message": WEB_PROMPT,
        "idempotencyKey": uuid.uuid4().hex,
        "timeoutMs": 75000,
    }
    print(f"\n[7] sessions.send — EXACT params:")
    print(f"  method : sessions.send")
    safe_send = {k_: v_ for k_, v_ in send_params.items()
                 if k_ != "message"}
    safe_send["message"] = f"[{len(WEB_PROMPT)} chars]"
    print(f"  params : {json.dumps(safe_send)}")

    send_task = asyncio.create_task(
        OPENCLAW_WS.request("sessions.send", send_params, timeout=85.0))

    # Collect events for up to 90s
    deadline = time.time() + 90.0
    collected: list[dict] = []
    while time.time() < deadline:
        if send_task.done() and not collected:
            await asyncio.sleep(3)  # brief grace for trailing events
        if send_task.done():
            break
        await asyncio.sleep(0.5)

    # Final wait
    try:
        send_res = await asyncio.wait_for(send_task, timeout=5.0)
    except asyncio.TimeoutError:
        send_res = {"ok": None, "error": {"message": "timeout"}}

    print(f"  send_ok: {send_res.get('ok')}")
    if not send_res.get("ok"):
        print(f"  send_error: {(send_res.get('error') or {}).get('message')}")

    # Analyse frames
    print(f"\n[8] Raw OC event frames captured: {len(raw_frames)}")
    name_counts: dict[str, int] = {}
    tool_frames: list[tuple[str, dict]] = []
    message_frames: list[tuple[str, dict]] = []
    for ev, payload in raw_frames:
        name_counts[ev] = name_counts.get(ev, 0) + 1
        if "tool" in ev.lower():
            tool_frames.append((ev, payload))
        if ev in ("session.message", "agent", "chat"):
            message_frames.append((ev, payload))

    print("  Event name → count:")
    for n, c in sorted(name_counts.items(), key=lambda x: -x[1]):
        print(f"    {n}: {c}")

    session_tool_present = "session.tool" in name_counts
    print(f"\n  session.tool present: {session_tool_present}")

    print(f"\n  tool frames ({len(tool_frames)}):")
    for ev, payload in tool_frames[:10]:
        safe_p = {k_: v_ for k_, v_ in payload.items()
                  if k_.lower() not in ("token", "key", "secret", "auth",
                                         "apikey", "password")}
        print(f"    {ev}: {_redact(json.dumps(safe_p)[:300])}")

    print(f"\n  message frames (first 3 excerpts):")
    for ev, payload in message_frames[:3]:
        text = (payload.get("text") or payload.get("message")
                or payload.get("content") or "")
        if isinstance(text, str):
            print(f"    {ev}: {text[:200]!r}")

    # Cleanup
    try:
        await OPENCLAW_WS.request("sessions.abort", {"key": key}, timeout=8.0)
        await OPENCLAW_WS.request("sessions.delete", {"key": key}, timeout=8.0)
    except Exception:
        pass

    # Gateway log
    print("\n[9] Gateway log decisive lines:")
    from app.services.openclaw_supervisor import SUPERVISOR
    gw_log = SUPERVISOR._gateway_log_path
    if gw_log and gw_log.exists():
        _kw = re.compile(
            r'tool|profile|agent|web_search|web_fetch|browser|'
            r'playwright|chromium|capability|effective|no tool|'
            r'disabled|skip|worker', re.IGNORECASE)
        _redact_re = re.compile(
            r'(?i)(key|token|secret|bearer|auth)\s*[:=]\s*[\w\-]{8,}')
        lines_found = 0
        with open(gw_log, encoding="utf-8", errors="replace") as f:
            for line in f:
                if _kw.search(line):
                    cleaned = _redact_re.sub(r'\1=<redacted>', line.rstrip())
                    print(f"  LOG> {cleaned}")
                    lines_found += 1
                    if lines_found >= 60:
                        break
        if lines_found == 0:
            print("  (no matching lines)")
    else:
        print(f"  (gateway log not found: {gw_log})")

    print("\n" + "=" * 70)
    print("SUMMARY")
    print("=" * 70)
    print(f"  WS connected              : {OPENCLAW_WS._connected.is_set()}")
    print(f"  catalog tool count        : {len(set(cat_tools))}")
    print(f"  effective tool count      : {len(set(eff_tools))}")
    print(f"  effective tool names      : {sorted(set(eff_tools))}")
    print(f"  session.tool present      : {session_tool_present}")
    print(f"  total raw frames          : {len(raw_frames)}")
    print(f"  event name→count          : {dict(sorted(name_counts.items()))}")
    print()

    await OPENCLAW_WS.stop()


if __name__ == "__main__":
    if PROBE_VIA == "ws":
        asyncio.run(probe_via_ws())
    else:
        probe_via_http()
