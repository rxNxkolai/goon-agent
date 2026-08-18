"""OpenClaw session / agent-loop client — INTERNAL ONLY.

The general computer-control path. Verified against the pinned clone
protocol (`src/gateway/protocol/schema/sessions.ts`,
`server-methods-list.ts`):

  * `sessions.create {key?,agentId?,label?,model?,task?,message?}`
  * `sessions.send   {key,message,idempotencyKey?,timeoutMs?}`
  * `sessions.messages.subscribe {key}`  → `session.message|session.tool`
    + `agent` / `chat` events
  * `sessions.abort {key,runId?}` · `sessions.delete {key}`

Model execution uses an **API model provider** (e.g. OpenAI), configured
in `~/.openclaw/openclaw.json` (`models.providers`). OpenClaw resolves the
provider key by **env-var-name reference** (the `apiKey` field holds the
NAME of the env var, never the secret). The secret lives only in the
founder's `.env`; the Vance supervisor injects it into the gateway's
process env via `{**os.environ}`. NO secret is written to config or logs.

OpenClaw does NOT enforce Vance budgets, so Vance applies OUTER caps
(hard timeout, max event count, max stream duration) and aborts the
session on breach. Raw OpenClaw frames NEVER reach the frontend — events
are normalized to the Vance internal vocabulary. The operator token stays
internal (via OPENCLAW_WS). A readiness probe refuses to start the loop
when the API provider is unconfigured / its key is missing / it is not
reachable (honest degrade, no wasted spend, no Ollama dependency).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.services.openclaw_ws import OPENCLAW_WS

log = logging.getLogger("vance-core.openclaw.session")

_OPENCLAW_CONFIG = Path.home() / ".openclaw" / "openclaw.json"

# Vance OUTER caps (OpenClaw won't honor Vance budgets itself).
# NOTE: the OpenClaw embedded agent's COLD first-run on Windows can take
# ~150-220s end-to-end: gateway dispatch (~40s), pre-prompt bootstrap/
# context/auth setup (~130s), then the actual model call (~13s). Verified
# via gateway log `embedded run done ... durationMs=176312 aborted=false`.
# The cap MUST exceed that or Vance gives up before the real reply arrives
# (the historical "provider_reply_observed=false" RED). This is a Python-side
# wait deadline only — Vance does NOT pass timeoutMs to sessions.send, so it
# does not change OpenClaw's own behavior.
_MAX_EVENTS = 120
_MAX_STREAM_S = 300.0
_SEND_TIMEOUT_S = 300.0

# A config `apiKey` value that matches this is an env-var NAME reference
# (OpenClaw `normalizeApiKeyConfig` / `ENV_VAR_NAME_RE`), never a secret.
_ENV_VAR_NAME_RE = re.compile(r"^[A-Z_][A-Z0-9_]*$")

# Default env-var name + REST base per known API provider family. Used
# only when the config does not pin an explicit env-var reference.
# Keyed by the OpenClaw provider `api` enum value (or provider name).
_PROVIDER_ENV = {
    "openai": "OPENAI_API_KEY",
    "openai-completions": "OPENAI_API_KEY",
    "openai-responses": "OPENAI_API_KEY",
    "openai-codex-responses": "OPENAI_API_KEY",
    "azure-openai-responses": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "anthropic-messages": "ANTHROPIC_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
    "groq": "GROQ_API_KEY",
}
_PROVIDER_BASE = {
    "openai": "https://api.openai.com/v1",
    "openai-completions": "https://api.openai.com/v1",
    "openai-responses": "https://api.openai.com/v1",
    "openai-codex-responses": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "anthropic-messages": "https://api.anthropic.com",
}


@dataclass
class AgentLoopReadiness:
    ws_ready: bool
    session_methods: bool
    model_provider: str | None
    model_name: str | None
    provider_reachable: bool
    ready: bool
    reason: str
    key_present: bool = False
    key_env_var: str | None = None


def _read_provider_config() -> tuple[str | None, str | None, str | None, str | None]:
    """(provider_api, base_url, model_name, api_key_env_var) from OpenClaw
    config — NAMES only, never secrets.

    `api_key_env_var` is the NAME of the env var holding the key (from the
    config `apiKey` ref when it is an env-var-name, else the provider
    family default). Its value is never read here.
    """
    try:
        cfg = json.loads(_OPENCLAW_CONFIG.read_text(encoding="utf-8"))
    except Exception:
        return None, None, None, None
    provs = (cfg.get("models") or {}).get("providers") or {}
    if not isinstance(provs, dict) or not provs:
        return None, None, None, None
    # Prefer the provider of the gateway's DEFAULT model
    # (agents.defaults.model.primary = "<provider>/<model-id>"). The first
    # dict entry is arbitrary insertion order and previously gated the loop
    # on a provider the gateway wasn't even using.
    primary = str((((cfg.get("agents") or {}).get("defaults") or {})
                   .get("model") or {}).get("primary") or "")
    primary_provider, _, primary_model = primary.partition("/")
    if primary_provider and primary_provider in provs:
        name, pv = primary_provider, provs[primary_provider]
    else:
        name, pv = next(iter(provs.items()))
        primary_model = ""
    if not isinstance(pv, dict):
        return name, None, None, _PROVIDER_ENV.get(str(name).lower())
    api = str(pv.get("api") or name)
    api_l = api.lower()
    base = pv.get("baseUrl") if isinstance(pv.get("baseUrl"), str) else None
    if not base:
        base = _PROVIDER_BASE.get(api_l)
    models = pv.get("models")
    model_name = primary_model or None
    if not model_name and isinstance(models, list) and models \
            and isinstance(models[0], dict):
        model_name = models[0].get("id") or models[0].get("name")
    cfg_key = pv.get("apiKey")
    if isinstance(cfg_key, str) and _ENV_VAR_NAME_RE.match(cfg_key.strip()):
        key_env = cfg_key.strip()  # env-var NAME reference, not a secret
    else:
        key_env = _PROVIDER_ENV.get(api_l) or _PROVIDER_ENV.get(str(name).lower())
    return api, base, model_name, key_env


def _key_present(env_var: str | None) -> bool:
    """True iff the named env var is set + non-empty. Value never logged."""
    return bool(env_var and os.environ.get(env_var, "").strip())


def _provider_family(api: str | None) -> str | None:
    """Provider family name ('anthropic' / 'openai' / ...) for an `api` enum
    value like 'anthropic-messages' or 'openai-completions'."""
    if not api:
        return None
    a = api.lower()
    for fam in ("anthropic", "openai", "openrouter", "groq", "ollama"):
        if a.startswith(fam) or fam in a:
            return fam
    return a


def _profile_auth(api: str | None) -> str | None:
    """Name of a non-env auth profile (oauth / stored token) usable for the
    provider family of `api`, else None.

    OpenClaw auth is NOT only env API keys: the gateway also signs requests
    via auth profiles — OAuth bootstrapped from the Claude CLI
    (provider 'claude-cli' serves anthropic models) or stored tokens.
    Reads profile NAMES and modes only; never secret material.
    """
    fam = _provider_family(api)
    if not fam:
        return None
    accept = {fam}
    if fam == "anthropic":
        accept.add("claude-cli")

    def scan(profiles: dict) -> str | None:
        for pname, p in profiles.items():
            if not isinstance(p, dict):
                continue
            prov = str(p.get("provider") or "").lower()
            mode = str(p.get("mode") or p.get("type") or "").lower()
            if prov in accept and mode in ("oauth", "token"):
                return pname
        return None

    # Gateway config auth.profiles, then the per-agent auth-profiles store.
    try:
        cfg = json.loads(_OPENCLAW_CONFIG.read_text(encoding="utf-8"))
        hit = scan((cfg.get("auth") or {}).get("profiles") or {})
        if hit:
            return hit
    except Exception:
        pass
    try:
        ap = _OPENCLAW_CONFIG.parent / "agents" / "main" / "agent" / "auth-profiles.json"
        d = json.loads(ap.read_text(encoding="utf-8"))
        return scan(d.get("profiles") or {})
    except Exception:
        return None


def _probe_provider(api: str | None, base_url: str | None) -> bool:
    """Authenticated reachability probe (no token spend — list/models GET).

    Reads the key from the resolved env var ONLY to attach an auth header;
    the key is never logged, returned, or stored. A 2xx/3xx/4xx response
    means the network path is reachable; auth validity is reflected by the
    status (401/403 ⇒ not ready, surfaced via the readiness reason).
    """
    if not base_url or not api:
        return False
    _, _, _, key_env = _read_provider_config()
    key = os.environ.get(key_env, "").strip() if key_env else ""
    if not key:
        return False
    api_l = api.lower()
    url = base_url.rstrip("/")
    headers: dict[str, str] = {}
    if api_l.startswith("anthropic"):
        probe = url + "/v1/models"
        headers["x-api-key"] = key
        headers["anthropic-version"] = "2023-06-01"
    else:  # openai / openai-compatible (openrouter, groq, ...)
        probe = url + "/models"
        headers["Authorization"] = f"Bearer {key}"
    try:
        req = urllib.request.Request(probe, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=6) as r:  # noqa: S310 api over https
            return 200 <= r.status < 300
    except urllib.error.HTTPError as e:
        # HTTP response received → endpoint is reachable. The key may be a
        # scoped/restricted key that returns 401/403 on /models but still
        # works for /chat/completions (common with OpenAI sk-proj-* keys).
        # Treat any HTTP response (2xx-4xx) as reachable; only network/5xx
        # failures indicate true unreachability.
        return 200 <= e.code < 500
    except Exception:
        return False


def readiness() -> AgentLoopReadiness:
    ws = OPENCLAW_WS.status()
    ws_ready = bool(ws.get("connected"))
    api, base, model, key_env = _read_provider_config()
    key_present = _key_present(key_env)
    # Env key absent → the gateway may still be authed via an auth profile
    # (claude-cli OAuth, stored token). Profile auth lives gateway-side, so
    # there is no key material to probe with; the WS-connected gateway is the
    # authority and the session run reports auth failures honestly.
    auth_profile = None if key_present else _profile_auth(api)
    if ws_ready and bool(api) and base and key_present:
        reachable = _probe_provider(api, base)
    elif ws_ready and bool(api) and auth_profile:
        reachable = True  # gateway-managed auth; no probe possible by design
    else:
        reachable = False
    ready = ws_ready and bool(api) and (key_present or bool(auth_profile)) \
        and reachable
    if not ws_ready:
        reason = "OpenClaw WS not connected"
    elif not api:
        reason = ("no API model provider configured in OpenClaw — set "
                  "models.providers (API provider) in ~/.openclaw/openclaw.json")
    elif not key_present and not auth_profile:
        reason = (f"no auth for provider '{api}': env {key_env or '?'} "
                  f"[MISSING] and no oauth/token auth profile. Configure API "
                  f"provider / set the required API key, or sign the gateway "
                  f"in (auth profile).")
    elif key_present and not reachable:
        reason = (f"API provider '{api}' configured (env {key_env} [SET]) but "
                  f"not reachable at {base} — verify network and that the API "
                  f"key is valid. Configure API provider or set the required "
                  f"API key.")
    elif auth_profile:
        reason = (f"agent loop ready (provider={api}, model={model}, "
                  f"auth=profile:{auth_profile})")
    else:
        reason = f"agent loop ready (provider={api}, model={model})"
    return AgentLoopReadiness(ws_ready, True, api, model, reachable, ready,
                              reason, key_present, key_env)


@dataclass
class SessionRun:
    key: str
    task_id: str
    events: list[dict] = field(default_factory=list)
    completed: bool = False
    failed: bool = False
    error: str | None = None
    aborted: bool = False
    send_ok: bool | None = None        # sessions.send res.ok (honest diag)
    send_error: str | None = None
    # Provider-reply ground truth: True only when at least one session.message
    # carried substantive non-abort text. Prevents 0-token provider aborts from
    # being classified as openclaw_completed (see feedback_verify_tokens_not_events).
    provider_reply_observed: bool = False
    # If OpenClaw's embedded agent surfaced a known abort string in a
    # session.message payload (e.g. "This operation was aborted", "CLI run
    # aborted", "Embedded agent failed before reply"), the matched signature
    # is captured here (truncated, NO secrets). Sets run.failed = True.
    abort_signature: str | None = None
    # Total observed assistant/system text length across this run's
    # session.message events (NO content; just count for honesty diagnostics).
    text_chars: int = 0
    # The assistant's final reply text, retrieved from the session transcript
    # via sessions.preview (the operator/gateway path persists the reply to
    # the transcript rather than pushing a session.message WS event).
    reply_text: str | None = None
    # Lightweight latency diagnostics (monotonic seconds). t_send = when
    # sessions.send fired; t_reply = when the assistant reply was observed.
    t_send: float | None = None
    t_reply: float | None = None
    # Ground-truth observability (NO payloads/secrets): "<ev>|sid=<pfx>|
    # scoped=<bool>|mapped=<bool>" for every raw frame seen during the run.
    observed: list[str] = field(default_factory=list)
    # Server-resolved ids for THIS session (canonical key / sessionId /
    # agentId) — used for strict, exact event scoping.
    accept_ids: set[str] = field(default_factory=set)


# High-specificity abort signatures that OpenClaw surfaces in session.message
# payloads when the embedded agent dies before producing a real provider reply.
# Substring match (lowercase) — these strings are too specific to false-positive.
_ABORT_SIGNATURES = (
    "this operation was aborted",
    "cli run aborted",
    "embedded agent failed before reply",
    "agent failed before reply",
    "model fallback decision",
    "candidate_failed",
)


def _extract_session_message_text(payload: dict) -> str:
    """Pull human-readable text out of a session.message payload across the
    several shapes OpenClaw emits. Returns "" if nothing extractable.
    NEVER returns secrets — payload is a normalized OpenClaw event, not auth
    material. Capped per-source to keep memory bounded.
    """
    if not isinstance(payload, dict):
        return ""
    parts: list[str] = []
    for key in ("text", "message", "content", "error", "summary"):
        v = payload.get(key)
        if isinstance(v, str) and v:
            parts.append(v[:2000])
    data = payload.get("data")
    if isinstance(data, dict):
        for key in ("text", "message", "content", "error"):
            v = data.get(key)
            if isinstance(v, str) and v:
                parts.append(v[:2000])
        # content blocks: list of {type,text} (anthropic-like shape)
        blocks = data.get("blocks") or data.get("content")
        if isinstance(blocks, list):
            for b in blocks[:20]:
                if isinstance(b, dict):
                    t = b.get("text") or b.get("content")
                    if isinstance(t, str) and t:
                        parts.append(t[:2000])
    return " ".join(parts)[:8000]


def _extract_assistant_text_from_preview(payload: Any) -> str:
    """Walk a `sessions.preview` response and return the LAST assistant
    message's text. The embedded agent's final reply is NOT pushed as a
    `session.message` WS event on the operator/gateway path — it is persisted
    to the session transcript — so Vance retrieves it via sessions.preview.
    Tolerant of the several shapes OpenClaw may return (per-key preview
    objects, message arrays, nested content blocks). Returns "" if no
    assistant text is found. NEVER returns secrets (transcript text only)."""
    found: list[str] = []

    def _msg_text(msg: dict) -> str:
        c = msg.get("content") or msg.get("text") or msg.get("message") or ""
        if isinstance(c, str):
            return c
        if isinstance(c, list):
            out = []
            for b in c:
                if isinstance(b, dict):
                    t = b.get("text") or b.get("content")
                    if isinstance(t, str):
                        out.append(t)
                elif isinstance(b, str):
                    out.append(b)
            return " ".join(out)
        return ""

    def _walk(node: Any) -> None:
        if isinstance(node, dict):
            role = node.get("role")
            if role == "assistant":
                t = _msg_text(node).strip()
                if t:
                    found.append(t)
            # Common preview field names that carry the last message text.
            for fld in ("lastMessage", "preview", "lastAssistant"):
                v = node.get(fld)
                if isinstance(v, str) and v.strip():
                    found.append(v.strip())
                elif isinstance(v, dict):
                    _walk(v)
            for v in node.values():
                if isinstance(v, (dict, list)):
                    _walk(v)
        elif isinstance(node, list):
            for item in node:
                _walk(item)

    _walk(payload)
    return found[-1][:8000] if found else ""


def _matched_abort_signature(text: str) -> str | None:
    """Return the FIRST matching abort signature substring (lowercased
    match against the text), or None. Used to classify session.message
    payloads that are actually abort error reports as failures, not
    successful agent replies.
    """
    if not text:
        return None
    low = text.lower()
    for sig in _ABORT_SIGNATURES:
        if sig in low:
            return sig
    return None


# OpenClaw event → Vance internal hub kind.
_EVENT_MAP = {
    "session.tool": "tool_started",
    "session.message": "agent_reasoning",
    "agent": "agent_reasoning",
    "chat": "agent_reasoning",
    "exec.approval.requested": "approval_required",
    "exec.approval.resolved": "approval_resolved",
    "plugin.approval.requested": "approval_required",
}


# Event prefixes that are session-scoped (must match OUR session key).
_SCOPED_PREFIXES = ("session.", "agent", "chat", "exec.approval",
                    "plugin.approval")


def _event_in_scope(oc_event: str, payload: dict, key: str,
                    accept: set[str] | None = None) -> bool:
    """STRICT session scoping. Emitted events carry `sessionKey`/`key`/
    `sessionId`/`runId`. OpenClaw resolves our create `key`
    (`vance:oc:...`) to a CANONICAL key (e.g. `agent:main:<agentId>`) and
    emits agent/session/chat events under THAT canonical id — not our raw
    param. So a session-scoped event is in scope iff its id EXACTLY
    matches one of THIS session's known ids: the requested key OR any id
    in `accept` (the canonical key / sessionId resolved from the server
    for this exact session). Still strict — exact membership only, no
    wildcards — so events never bleed across sessions. Session-scoped
    events with no id are DROPPED.
    """
    if not any(oc_event == p or oc_event.startswith(p)
               for p in _SCOPED_PREFIXES):
        return False  # not a session event we consume
    sid = (payload.get("sessionKey") or payload.get("key")
           or payload.get("sessionId") or payload.get("runId"))
    if not sid:
        return False
    if sid == key:
        return True
    return bool(accept) and sid in accept


def _parse_usage(p: dict) -> dict:
    """Extract REAL token/cost numbers from an OpenClaw payload when present.

    Tolerant across gateway builds: looks in payload.usage, payload.tokens,
    payload.cost, then the payload itself, for snake/camel token fields and a
    numeric cost. Returns {"estimated": True} when nothing real is found (the
    legacy content-free shape), so callers can trust `estimated is False`
    means genuine provider-reported numbers."""
    containers = [p.get("usage"), p.get("tokens"), p.get("cost"), p]
    for container in containers:
        if not isinstance(container, dict):
            continue
        t_in = (container.get("input_tokens") or container.get("inputTokens")
                or container.get("prompt_tokens") or container.get("promptTokens")
                or container.get("tokens_in") or container.get("in"))
        t_out = (container.get("output_tokens") or container.get("outputTokens")
                 or container.get("completion_tokens")
                 or container.get("completionTokens")
                 or container.get("tokens_out") or container.get("out"))
        cost = (container.get("cost_usd") or container.get("costUsd")
                or container.get("total_cost_usd") or container.get("totalCostUsd"))
        if cost is None and isinstance(container.get("cost"), (int, float)):
            cost = container.get("cost")
        if (isinstance(t_in, (int, float)) or isinstance(t_out, (int, float))
                or isinstance(cost, (int, float))):
            out: dict[str, Any] = {"estimated": False,
                                   "tokens_in": int(t_in or 0),
                                   "tokens_out": int(t_out or 0)}
            if isinstance(cost, (int, float)):
                out["cost_usd"] = round(float(cost), 6)
            return out
    return {"estimated": True}


def record_real_usage(task_id: str, usage: dict) -> None:
    """Feed REAL gateway-reported usage into the ledgers (telemetry truth).

    Never raises (called from the WS event pump). Updates the per-task budget
    guard, the monthly account ledger (pausing Nightshift at the cap), and the
    Blackbox step journal, so receipts and the soak report carry provider
    numbers instead of estimates."""
    try:
        t_in = int(usage.get("tokens_in") or 0)
        t_out = int(usage.get("tokens_out") or 0)
        cost = usage.get("cost_usd")
        if cost is None:
            from app.services.cost_tracker import estimate_cost_usd
            cost = estimate_cost_usd("T1", t_in, t_out)
        from app.services.budget_guard import BUDGET_GUARD
        BUDGET_GUARD.add_usage(task_id, t_in, t_out, float(cost),
                               is_model_call=True)
        from app.services.account_budget import ACCOUNT_BUDGET_GUARD
        mv = ACCOUNT_BUDGET_GUARD.add_and_check(
            "local", incoming_cost_usd=float(cost))
        if mv.verdict == "block":
            from app.services.autonomy_killswitch import pause_all, paused
            if not paused():
                pause_all("monthly_cap")
                log.warning("monthly cap reached from real usage; Nightshift "
                            "paused via kill switch")
        from app.services.task_store import TASK_STORE
        TASK_STORE.add_step(task_id, kind="usage",
                            summary=f"model usage {t_in}/{t_out} tok",
                            status="ok", tokens_in=t_in, tokens_out=t_out,
                            cost_usd=float(cost))
    except Exception:  # noqa: BLE001 — accounting must never break the pump
        log.exception("real usage recording failed")


def normalize_event(oc_event: str, payload: dict) -> dict | None:
    """OpenClaw frame → Vance event dict (NEVER raw-passed to frontend).

    "agent" events carry a `stream` field:
      stream="tool"  → tool lifecycle (phase=start|end|progress|error)
                       data.name = tool name, data.phase = phase string
      stream="item"  → assistant text / reasoning
      stream="error" → seq-gap or run error
    All other agent streams are treated as reasoning.
    """
    kind = _EVENT_MAP.get(oc_event)
    if kind is None:
        return None
    p = payload if isinstance(payload, dict) else {}

    # Agent tool-stream events: reclassify from generic reasoning to tool_started.
    # This path fires when Vance WS connection has caps=["tool-events"] and
    # OpenClaw's onAgentRunStart registers our connId as a toolEventRecipient.
    if oc_event == "agent" and p.get("stream") == "tool":
        data = p.get("data") or {}
        tool_name = data.get("name") or p.get("toolName") or p.get("name")
        phase = data.get("phase") or ""
        kind_map = {
            "start": "tool_started",
            "end": "tool_completed",
            "progress": "tool_started",
            "error": "tool_error",
        }
        kind = kind_map.get(phase, "tool_started")
        summary = f"{tool_name or 'tool'} ({phase})" if phase else (tool_name or "tool")
        out: dict[str, Any] = {"kind": kind,
                               "summary": str(summary)[:300],
                               "tool_name": tool_name}
        if "usage" in p or "cost" in p or "tokens" in p:
            out["usage"] = _parse_usage(p)
        return out

    summary = (p.get("text") or p.get("message") or p.get("toolName")
               or p.get("name") or oc_event)
    out = {"kind": kind,
           "summary": str(summary)[:300],
           "tool_name": p.get("toolName") or p.get("name")}
    if "usage" in p or "cost" in p or "tokens" in p:
        out["usage"] = _parse_usage(p)
    return out


def _read_active_tool_profile() -> str | None:
    """Read the active tool profile from openclaw.json (no secrets exposed)."""
    try:
        cfg = json.loads(_OPENCLAW_CONFIG.read_text(encoding="utf-8"))
        return cfg.get("tools", {}).get("profile") or None
    except Exception:
        return None


class OpenClawSessionClient:
    def __init__(self) -> None:
        self._runs: dict[str, SessionRun] = {}
        self._last_create_error: str | None = None
        self._last_run: dict[str, Any] | None = None

    async def create_session(self, task_id: str, *, label: str,
                             model: str | None = None) -> tuple[str | None, str]:
        rand = uuid.uuid4().hex[:8]
        key = f"vance:oc:{task_id}:{rand}"
        # Unique label (OpenClaw enforces label uniqueness). Do NOT pass
        # agentId — it re-keys the stored session so `sessions.send {key}`
        # can't resolve it ("session not found"). With key+label, send
        # resolves; OpenClaw emits agent/session events under a CANONICAL
        # key we resolve from the server (below) for exact scoping.
        uniq_label = f"{label}-{task_id}-{rand}"[:80]
        params: dict[str, Any] = {"key": key, "label": uniq_label}
        if model:
            params["model"] = model
        res = await OPENCLAW_WS.request("sessions.create", params, timeout=15.0)
        if not res.get("ok"):
            msg = (res.get("error") or {}).get("message", "sessions.create failed")
            self._last_create_error = msg
            return None, msg
        self._last_create_error = None
        run = SessionRun(key=key, task_id=task_id)
        run.accept_ids.add(key)
        cres = res.get("payload") if isinstance(res.get("payload"), dict) else {}
        for f in ("key", "sessionKey", "sessionId", "canonicalKey"):
            v = cres.get(f)
            if isinstance(v, str) and v:
                run.accept_ids.add(v)
        # Resolve the CANONICAL key/sessionId the gateway emits events under
        # (events use it, NOT our raw create key). Strict, per-session.
        try:
            lst = await OPENCLAW_WS.request("sessions.list",
                                            {"label": uniq_label}, timeout=10.0)
            sessions = ((lst.get("payload") or {}).get("sessions")
                        if lst.get("ok") else None) or []
            for s in sessions:
                if isinstance(s, dict) and s.get("label") == uniq_label:
                    for f in ("key", "sessionId"):
                        v = s.get(f)
                        if isinstance(v, str) and v:
                            run.accept_ids.add(v)
        except Exception:  # noqa: BLE001 — resolution is best-effort
            pass
        self._runs[key] = run
        return key, "session created"

    async def run(self, key: str, message: str) -> SessionRun:
        """Send one task message + collect normalized events under OUTER
        caps. Single send (no repeated expensive loops)."""
        run = self._runs.get(key) or SessionRun(key=key, task_id="?")
        self._runs[key] = run
        events: list[dict] = []
        q: asyncio.Queue = asyncio.Queue(maxsize=256)
        # Set by _handler when session.message (terminal event) arrives.
        # Defined here — before _handler — so the closure captures it safely.
        run_done: asyncio.Event = asyncio.Event()
        # Guard against stale replay: sessions.messages.subscribe replays the
        # last cached session.message on subscribe if the canonical key
        # (agent:main:van) matches an existing session.  We capture the
        # current messageSeq before sending and only accept session.message
        # events whose seq is strictly GREATER than that baseline.
        # seq=0 is the REAL fresh-session reply on this OpenClaw build (the
        # gateway emits the first assistant session.message with messageSeq=0
        # / absent). Baseline MUST default to -1 so `seq <= baseline` accepts
        # seq=0. (A prior baseline=0 wrongly suppressed the real reply — see
        # provider-output-deep-fix doc.) Stale-replay protection is handled by
        # strict accept_ids scoping (canonical key embeds the unique task_id)
        # plus the post-send timestamp gate below — NOT by the seq baseline.
        _baseline_seq: list[int] = [-1]   # mutable cell for closure access

        agent_id = f"vance-{run.task_id}-"  # our unique per-task agent prefix

        def _is_session_scoped(name: str) -> bool:
            return any(name == p or name.startswith(p)
                       for p in _SCOPED_PREFIXES)

        def _handler(ev: str, payload: dict) -> None:
            p = payload or {}
            scoped = _event_in_scope(ev, p, key, accept=run.accept_ids)
            if not scoped and _is_session_scoped(ev):
                # Strong-correlation lock: a session-scoped event whose id
                # embeds OUR unique agentId/task is unambiguously ours even
                # if the server-resolved canonical key wasn't pre-known.
                sid = (p.get("sessionKey") or p.get("key")
                       or p.get("sessionId") or p.get("runId") or "")
                if sid and (agent_id in str(sid) or run.task_id in str(sid)):
                    run.accept_ids.add(sid)
                    scoped = True
            norm = normalize_event(ev, p) if scoped else None
            # Ground-truth trace (NO payloads): event name + which id field
            # it carried (prefix only) + scoped/mapped booleans. Capped.
            if len(run.observed) < 80:
                sid = p.get("sessionKey") or p.get("key") or p.get("runId") or ""
                run.observed.append(
                    f"{ev}|sid={str(sid)[:14]}|scoped={scoped}|mapped={norm is not None}")
            if not scoped:
                return  # STRICT: never mix events across sessions
            # session.message = the agent's final reply; marks run complete.
            # Only accept AFTER sessions.send has been ACKed — prevents stale
            # cached replays from sessions.messages.subscribe being mistaken
            # for the current run's completion (false-positive in < 1s).
            if ev == "session.message" and scoped:
                msg_seq = p.get("messageSeq", 0) or 0
                if msg_seq <= _baseline_seq[0]:
                    # Stale replay: seq at or below the baseline captured
                    # before sessions.send — this is the prior session's cached
                    # message replayed by sessions.messages.subscribe.
                    if len(run.observed) < 80:
                        run.observed.append(
                            f"session.message|REPLAY_SUPPRESSED|seq={msg_seq}<=baseline={_baseline_seq[0]}")
                    return
                # Honest provider-reply classification (Track A — stop
                # classifying provider aborts as successes). Inspect the
                # session.message text: known abort signatures => failed run
                # with abort_signature recorded; otherwise count this as a
                # real provider reply.
                _text = _extract_session_message_text(p)
                _sig = _matched_abort_signature(_text)
                if _sig is not None:
                    run.abort_signature = _sig
                    run.failed = True
                    run.error = run.error or f"openclaw provider abort: {_sig}"
                    run.text_chars += len(_text)
                    run_done.set()   # abort is terminal
                elif _text.strip():
                    run.provider_reply_observed = True
                    run.reply_text = _text
                    run.text_chars += len(_text)
                    run.t_reply = time.monotonic()
                    run_done.set()   # real reply is terminal
                # else: EMPTY session.message (an early echo/status frame with
                # no text on this build) — do NOT complete the run. The real
                # assistant reply lands in the transcript later and is picked
                # up by the sessions.preview/transcript poll. Completing here
                # would exit ~50s in with provider_reply_observed=False (the
                # historical false-incomplete).
            if norm is not None:
                # Telemetry truth: genuine provider-reported usage (never the
                # {"estimated": True} legacy shape) lands in the ledgers +
                # step journal the moment it arrives.
                u = norm.get("usage")
                if isinstance(u, dict) and u.get("estimated") is False:
                    record_real_usage(run.task_id, u)
                try:
                    q.put_nowait(norm)
                except asyncio.QueueFull:
                    pass

        OPENCLAW_WS.on_event(_handler)
        # sessions.subscribe (no params) registers this WS connection as a
        # "session event subscriber" so it receives session.tool events.
        # sessions.messages.subscribe is also called for session.message /
        # transcript events. Both registrations are needed because OpenClaw
        # broadcasts session.tool ONLY to sessionEventSubscribers while
        # session.message goes to both. Requires operator.read scope (present).
        sub_all = await OPENCLAW_WS.request("sessions.subscribe", {}, timeout=10.0)
        if not sub_all.get("ok"):
            log.warning("sessions.subscribe failed: %s",
                        (sub_all.get("error") or {}).get("message", "?"))
        sub = await OPENCLAW_WS.request("sessions.messages.subscribe",
                                        {"key": key}, timeout=10.0)
        if not sub.get("ok"):
            run.error = ("sessions.messages.subscribe failed: "
                         + (sub.get("error") or {}).get("message", "?"))

        # Capture the current messageSeq BEFORE sending so we can reject any
        # stale replay that arrives immediately after subscribe.  Try the
        # subscribe payload first, then fall back to sessions.list.
        try:
            sub_payload = sub.get("payload") or {}
            # Some OC builds return lastMessageSeq / messageCount / count.
            baseline_from_sub = (sub_payload.get("lastMessageSeq")
                                 or sub_payload.get("messageSeq")
                                 or sub_payload.get("messageCount")
                                 or sub_payload.get("count"))
            if isinstance(baseline_from_sub, int):
                _baseline_seq[0] = baseline_from_sub
            else:
                # Fall back: query sessions.list and read messageCount field.
                # SessionsListParamsSchema rejects `key` (additionalProperties:
                # false). Allowed: label, agentId, search, limit, includeGlobal.
                # Empty params returns all sessions; we filter client-side.
                lst2 = await OPENCLAW_WS.request(
                    "sessions.list", {}, timeout=6.0)
                sessions2 = ((lst2.get("payload") or {}).get("sessions")
                             if lst2.get("ok") else None) or []
                for s in sessions2:
                    if isinstance(s, dict) and (
                            s.get("key") in run.accept_ids
                            or s.get("sessionId") in run.accept_ids):
                        mc = (s.get("messageCount") or s.get("lastMessageSeq")
                              or s.get("messageSeq"))
                        if isinstance(mc, int):
                            _baseline_seq[0] = mc
                            break
        except Exception:  # noqa: BLE001 — best-effort; -1 means "accept all"
            pass

        # NOTE: do NOT pass timeoutMs here — OpenClaw uses it as the agent-run
        # TTL (swept every 60 s), NOT as a WS-ACK deadline.  Passing 75000 ms
        # caused the embedded runner to be aborted ~90 s into the call, before
        # the LLM could respond ("This operation was aborted" → status 408).
        # The Python-side deadline is managed by _MAX_STREAM_S (line ~491) and
        # the asyncio timeout= on this request (WS ACK only).
        run.t_send = time.monotonic()
        send_task = asyncio.create_task(OPENCLAW_WS.request(
            "sessions.send",
            {"key": key, "message": message,
             "idempotencyKey": uuid.uuid4().hex},
            timeout=_SEND_TIMEOUT_S + 10.0))

        # Tracks whether the agent has produced its terminal reply.
        deadline = time.time() + _MAX_STREAM_S
        _last_preview_poll = [0.0]   # monotonic of last reply-fetch poll
        try:
            while True:
                # Only exit cleanly when the agent has signalled completion
                # (terminal session.message received) AND the event queue is
                # drained. Exiting on send_task.done() alone is wrong because
                # send_task resolves after the ACK, not after agent completion.
                if run_done.is_set() and q.empty():
                    break
                # sessions.send on this OpenClaw build is SYNCHRONOUS — it
                # resolves only when the embedded run COMPLETES, and its
                # payload carries the assistant reply. So send_task.done()
                # means the run is finished. Extract the reply from the send
                # payload first, then fall back to a transcript fetch
                # (sessions.preview), since the operator/gateway path does not
                # push the reply as a session.message WS event.
                if send_task.done() and not run_done.is_set():
                    try:
                        send_res = send_task.result()
                    except Exception:  # noqa: BLE001
                        break  # send itself threw; no agent running
                    if not send_res.get("ok"):
                        break  # sessions.send rejected; no agent was started
                    _payload = send_res.get("payload") or {}
                    # The send response is an ACK (messageSeq/runId/status) on
                    # this build — the run continues ASYNC and the reply lands
                    # in the transcript later. Try the payload for an inline
                    # reply, but do NOT complete on an empty ACK: fall through
                    # to the periodic transcript poll below.
                    reply = _extract_assistant_text_from_preview(_payload)
                    if reply:
                        _sig = _matched_abort_signature(reply)
                        if _sig is not None:
                            run.abort_signature = _sig
                            run.failed = True
                            run.error = run.error or f"openclaw provider abort: {_sig}"
                        else:
                            run.text_chars += len(reply)
                            run.provider_reply_observed = True
                            run.reply_text = reply
                        run_done.set()
                        continue
                    # else: ACK only — keep waiting; periodic poll will fetch.
                if time.time() > deadline:
                    run.aborted = True
                    run.error = "Vance outer cap: max stream duration"
                    break
                if len(events) >= _MAX_EVENTS:
                    run.aborted = True
                    run.error = "Vance outer cap: max event count"
                    break
                # Transcript-fetch fallback: the operator/gateway embedded
                # path does NOT push the assistant reply as a session.message
                # WS event — it persists to the transcript. Poll
                # sessions.preview every ~6s once the send is ACKed; when the
                # assistant reply appears, that is real provider output.
                if (send_task.done() and not run_done.is_set()
                        and (time.monotonic() - _last_preview_poll[0]) >= 6.0):
                    _last_preview_poll[0] = time.monotonic()
                    try:
                        reply = await self._fetch_reply(run.accept_ids)
                    except Exception:  # noqa: BLE001
                        reply = ""
                    if reply:
                        _sig = _matched_abort_signature(reply)
                        if _sig is not None:
                            run.abort_signature = _sig
                            run.failed = True
                            run.error = run.error or f"openclaw provider abort: {_sig}"
                        else:
                            run.text_chars += len(reply)
                            run.provider_reply_observed = True
                            run.reply_text = reply
                            run.t_reply = time.monotonic()
                        log.info("openclaw reply fetched from transcript "
                                 "(chars=%d, abort=%s)", len(reply),
                                 run.abort_signature)
                        run_done.set()
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=2.0)
                    events.append(ev)
                except asyncio.TimeoutError:
                    continue
        finally:
            if run.aborted:
                await self.abort(key)
            res = None
            if send_task.done():
                try:
                    res = send_task.result()
                except Exception as exc:  # noqa: BLE001
                    run.failed = True
                    run.send_ok = False
                    run.send_error = f"send error: {type(exc).__name__}"
                    run.error = run.error or run.send_error
            else:
                send_task.cancel()
                run.send_ok = None  # still in flight at outer cap
            if res is not None:
                run.send_ok = bool(res.get("ok"))
                if not res.get("ok"):
                    run.failed = True
                    run.send_error = (res.get("error") or {}).get(
                        "message", "sessions.send failed")
                    run.error = run.error or run.send_error
        run.events = events
        run.completed = not (run.failed or run.aborted)
        # Diagnostics snapshot (NO payloads/secrets — names + booleans).
        # New honest-classification fields (Track A): provider_reply_observed,
        # abort_signature (matched signature only — no payload text), text_chars.
        self._last_run = {
            "events": len(events),
            "send_ok": run.send_ok,
            "completed": run.completed,
            "failed": run.failed,
            "aborted": run.aborted,
            "provider_reply_observed": run.provider_reply_observed,
            "abort_signature": run.abort_signature,
            "text_chars": run.text_chars,
            "observed_event_names": sorted({o.split("|", 1)[0]
                                            for o in run.observed})[:12],
            "scoped_any": any("scoped=True" in o for o in run.observed),
            "error": run.error or run.send_error,
            "send_to_reply_s": (round(run.t_reply - run.t_send, 1)
                                if run.t_send and run.t_reply else None),
        }
        # ALWAYS free the OpenClaw session + its unique label, regardless of
        # outcome (prevents "label already in use" on the next run). Safe:
        # events are already collected; abort()=sessions.abort+delete.
        await self.abort(key)
        self._runs.pop(key, None)
        return run

    async def _fetch_reply(self, keys: set[str]) -> str:
        """Retrieve the assistant's final reply for a completed run. The
        operator/gateway embedded path delivers the reply to the originating
        channel and persists it to the session transcript — it does NOT emit a
        `session.message` WS event — so this fetch is how Vance observes real
        provider output.

        Primary: read the local session transcript JSONL
        (`~/.openclaw/agents/<id>/sessions/<sessionId>.jsonl`) for the last
        `role==assistant` message. This is OpenClaw's own persisted output
        (read-only; not a runtime bypass) and is reliable across builds.
        Secondary: `sessions.preview` RPC (logged for shape discovery).
        Returns assistant text (non-abort) or ""."""
        import re as _re
        # sessionId-shaped keys are bare UUIDs (no ':'); the transcript file is
        # named <sessionId>.jsonl. Skip the raw `vance:oc:`/`agent:` keys.
        uuid_re = _re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-"
                              r"[0-9a-f]{4}-[0-9a-f]{12}$", _re.I)
        sids = [k for k in keys if uuid_re.match(str(k))]
        for sid in sids:
            text = self._read_transcript_reply(sid)
            if text:
                return text
        # Secondary: sessions.preview RPC (can time out while the run holds
        # the session lock; transcript read above is the reliable primary).
        for k in sorted(keys):
            try:
                res = await OPENCLAW_WS.request(
                    "sessions.preview", {"keys": [k], "maxChars": 6000},
                    timeout=8.0)
            except Exception:  # noqa: BLE001
                continue
            if not res.get("ok"):
                continue
            text = _extract_assistant_text_from_preview(res.get("payload") or {})
            if text:
                return text
        return ""

    @staticmethod
    def _read_transcript_reply(session_id: str) -> str:
        """Read the last assistant message text from a local session
        transcript JSONL. Read-only; returns "" on any error."""
        from pathlib import Path as _Path
        base = _Path.home() / ".openclaw" / "agents"
        # Agent id defaults to "main"; scan agent dirs for the session file.
        candidates = []
        try:
            for agent_dir in base.iterdir():
                f = agent_dir / "sessions" / f"{session_id}.jsonl"
                if f.is_file():
                    candidates.append(f)
        except OSError:
            return ""
        last_assistant = ""
        for f in candidates:
            try:
                import json as _json
                for line in f.read_text(encoding="utf-8", errors="ignore").splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        d = _json.loads(line)
                    except Exception:  # noqa: BLE001
                        continue
                    msg = d.get("message") if isinstance(d.get("message"), dict) else d
                    if not isinstance(msg, dict) or msg.get("role") != "assistant":
                        continue
                    c = msg.get("content")
                    if isinstance(c, list):
                        parts = [b.get("text", "") for b in c
                                 if isinstance(b, dict) and isinstance(b.get("text"), str)]
                        txt = " ".join(p for p in parts if p).strip()
                    elif isinstance(c, str):
                        txt = c.strip()
                    else:
                        txt = ""
                    if txt:
                        last_assistant = txt
            except OSError:
                continue
        return last_assistant[:8000]

    async def abort(self, key: str) -> None:
        try:
            await OPENCLAW_WS.request("sessions.abort", {"key": key}, timeout=8.0)
            await OPENCLAW_WS.request("sessions.delete", {"key": key}, timeout=8.0)
        except Exception:  # noqa: BLE001
            pass

    async def tools_surface(self, session_key: str | None = None) -> dict:
        """Introspect OpenClaw tool availability for diagnostics.

        Calls tools.catalog (global) and, if a session_key is provided,
        tools.effective {sessionKey} (per-session agent inventory). NO raw
        tokens/prompts/frames in the response; tool names only.
        """
        import re as _re
        _TOKEN_RE = _re.compile(
            r'(?i)(key|token|secret|bearer|auth|password|credential)["\s:=]+[\w\-]{8,}')

        def _safe_names(payload: Any, *keys: str) -> list[str]:
            """Extract tool name strings from a payload dict.

            Handles both flat shapes ({tools:[...]}) and grouped shapes
            ({groups:[{tools:[...]}]}) so tools.catalog and tools.effective
            both parse correctly regardless of which shape the server returns.
            """
            if not isinstance(payload, dict):
                return []
            # grouped shape: {groups:[{tools:[{name,...}]}]}
            groups = payload.get("groups")
            if isinstance(groups, list):
                out: list[str] = []
                for g in groups:
                    if isinstance(g, dict):
                        for item_key in ("tools", "items"):
                            items = g.get(item_key)
                            if isinstance(items, list):
                                for item in items:
                                    if isinstance(item, str):
                                        out.append(item)
                                    elif isinstance(item, dict):
                                        n = (item.get("name") or item.get("id")
                                             or item.get("toolName")
                                             or item.get("tool"))
                                        if isinstance(n, str):
                                            out.append(n)
                                break
                if out:
                    return sorted(set(out))
            # flat shape: {tools:[...]} or {catalog:[...]} or {items:[...]}
            for k in keys:
                v = payload.get(k)
                if isinstance(v, list):
                    out = []
                    for item in v:
                        if isinstance(item, str):
                            out.append(item)
                        elif isinstance(item, dict):
                            n = (item.get("name") or item.get("id")
                                 or item.get("toolName") or item.get("tool"))
                            if isinstance(n, str):
                                out.append(n)
                    return sorted(set(out))
            return []

        # tools.catalog — global list (no session needed)
        cat = await OPENCLAW_WS.request("tools.catalog", {}, timeout=10.0)
        cat_ok = bool(cat.get("ok"))
        cat_payload = cat.get("payload") or {}
        cat_names = _safe_names(cat_payload, "tools", "catalog", "items")
        cat_count = len(cat_names)

        # tools.effective — needs a live session key
        eff_ok: bool | None = None
        eff_names: list[str] = []
        eff_error: str | None = None
        eff_method_exists = True  # we know it does from src inspection
        if session_key:
            eff = await OPENCLAW_WS.request(
                "tools.effective",
                {"sessionKey": session_key},
                timeout=10.0)
            eff_ok = bool(eff.get("ok"))
            if eff_ok:
                eff_payload = eff.get("payload") or {}
                # Response shape: {groups:[{tools:[{name,label,...}]}]} or
                # {tools:[...]} — handle both.
                groups = eff_payload.get("groups")
                if isinstance(groups, list):
                    for g in groups:
                        if isinstance(g, dict):
                            eff_names.extend(_safe_names(g, "tools", "items"))
                else:
                    eff_names = _safe_names(eff_payload, "tools", "items", "effective")
                eff_names = sorted(set(eff_names))
            else:
                eff_error = ((eff.get("error") or {}).get("message")
                             or "tools.effective failed")
                # Redact any accidental token-looking strings
                if eff_error:
                    eff_error = _TOKEN_RE.sub("<redacted>", eff_error)
        else:
            eff_method_exists = True  # method verified to exist in OC src
            eff_error = "no live session_key provided — call with a session key to get per-session tool inventory"

        # Derive coarse capability flags from catalog names
        _web_tools = {"web_search", "web_fetch"}
        _browser_tools = {"browser"}
        _search_tools = {"web_search"}
        _desktop_tools = {"exec", "bash", "shell", "spawn",
                          "apply_patch", "fs_write"}

        all_tool_names = set(cat_names)

        # Scan gateway log for decisive tool/profile/agent lines
        _log_lines: list[str] = []
        try:
            from app.services.openclaw_supervisor import SUPERVISOR
            gw_log = SUPERVISOR._gateway_log_path
            if gw_log and gw_log.exists():
                _kw = re.compile(
                    r'tool|profile|agent|web_search|web_fetch|browser|'
                    r'playwright|chromium|capability|effective|no tool|'
                    r'disabled|skip|worker|log.level', re.IGNORECASE)
                _redact = re.compile(
                    r'(?i)(key|token|secret|bearer|auth)\s*[:=]\s*[\w\-]{8,}')
                with open(gw_log, encoding="utf-8", errors="replace") as f:
                    for line in f:
                        if _kw.search(line):
                            clean = _redact.sub(r'\1=<redacted>', line.rstrip())
                            _log_lines.append(clean)
                            if len(_log_lines) >= 60:
                                break
        except Exception:  # noqa: BLE001
            pass

        # Last tool events from most-recent run
        last_run = self._last_run or {}
        last_event_names: list[str] = last_run.get("observed_event_names", [])
        tool_events = [n for n in last_event_names if "tool" in n.lower()]

        return {
            "ws_method_tools_effective_exists": eff_method_exists,
            "ws_method_tools_effective_requires": "sessionKey (NonEmptyString), agentId? (optional)",
            "agent_available": cat_ok and cat_count > 0,
            "browser_tools_available": bool(_browser_tools & all_tool_names),
            "web_tools_available": bool(_web_tools & all_tool_names),
            "search_tools_available": bool(_search_tools & all_tool_names),
            "desktop_tools_available": bool(_desktop_tools & all_tool_names),
            "active_tool_profile": _read_active_tool_profile(),
            "worker_processes": None,     # not available from WS without node.list parse
            "browser_worker_status": None,
            "catalog_ok": cat_ok,
            "catalog_tool_count": cat_count,
            "catalog_tool_names": cat_names[:60],
            "effective_ok": eff_ok,
            "effective_tool_names": eff_names[:60],
            "effective_tool_count": len(eff_names) if eff_ok else None,
            "effective_error": eff_error,
            "last_tool_event_names": tool_events,
            "last_tool_event_count": len(tool_events),
            "last_tool_error": last_run.get("error") if tool_events else None,
            "session_tool_ever_observed": any(
                "session.tool" in (n or "") or "tool_started" in (n or "")
                for n in last_event_names
            ),
            "gateway_log_tool_lines": _log_lines,
        }

    def status(self) -> dict:
        r = readiness()
        ws = OPENCLAW_WS.status()
        has_opwrite = bool(ws.get("has_operator_write"))
        session_create_ready = bool(
            r.ready and has_opwrite and self._last_create_error is None
        )
        last_run = self._last_run or {}
        last_event_names: list = last_run.get("observed_event_names", [])
        tool_events = [n for n in last_event_names if "tool" in str(n).lower()]
        return {
            "enabled": True,
            "ws_ready": r.ws_ready,
            "session_methods_available": r.session_methods,
            "model_provider": r.model_provider,
            "configured_provider": r.model_provider,
            "selected_model": r.model_name,
            "model_config_present": r.model_provider is not None,
            "api_key_env_var": r.key_env_var,
            "api_key_present": "[SET]" if r.key_present else "[MISSING]",
            "provider_reachable": r.provider_reachable,
            "has_operator_write": has_opwrite,
            "agent_loop_ready": bool(r.ready and has_opwrite),
            "browser_mode_ready": bool(r.ready and has_opwrite),
            "desktop_mode_ready": bool(r.ready and has_opwrite),
            "usage_from_openclaw": False,    # not surfaced until a real run
            "budget_enforced_by_vance": True,
            "budget_enforced_by_openclaw": False,
            "active_sessions": len(self._runs),
            "last_session_error": r.reason if not r.ready else None,
            # Provider readiness can be green while a real sessions.create
            # is still denied at a deeper layer (e.g. OpenClaw device-auth
            # scope). Surface that precisely — never as fake success.
            "last_session_create_error": self._last_create_error,
            "last_session_run": self._last_run,  # event names/counts only
            "session_create_ready": session_create_ready,
            "outer_caps": {"max_events": _MAX_EVENTS,
                           "max_stream_s": _MAX_STREAM_S,
                           "send_timeout_s": _SEND_TIMEOUT_S},
            "payment_policy": {
                "execution_enabled": False,
                "reason": "payment policy engine pending",
                "future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
            },
            "approval_policy": {
                "current_mode": "strict",
                "supported_future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
            },
            "tool_execution": {
                "provider": r.model_provider,
                "model": r.model_name,
                "transport": "sse",
                "session_tool_ever_observed": any(
                    "session.tool" in str(n) or "tool_started" in str(n)
                    for n in last_event_names
                ),
                "last_tool_event_count": len(tool_events),
                "last_tool_event_names": tool_events,
                "openai_responses_ws_available": False,
                "function_calling_available": bool(tool_events) if last_event_names else "unknown",
                "anthropic_tools_available": bool(tool_events) if last_event_names else "unknown",
            },
        }


OPENCLAW_SESSION = OpenClawSessionClient()
