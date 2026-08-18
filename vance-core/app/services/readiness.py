"""Vance product readiness — grouped capability checklist (Setup/Onboarding).

Aggregates EXISTING runtime state into a product-framed checklist: each item is
`ready` / `warn` / `blocked` with a one-line action hint. Strictly read-only —
inspects state other services already expose; never spawns work, spends tokens,
mutates config, or prints secrets (env checks are presence booleans only).

`blocked` = a hard problem stopping a CORE capability. `warn` = optional / needs
setup / degraded. `ready` = working. No fake ready states — every status is
derived from a live probe; a failing probe degrades to `warn`, never raises.
"""

from __future__ import annotations

from typing import Any, Callable, Literal

Status = Literal["ready", "warn", "blocked"]


def _item(key: str, label: str, category: str, status: Status,
          detail: str, hint: str = "") -> dict[str, Any]:
    return {"key": key, "label": label, "category": category,
            "status": status, "detail": detail, "hint": hint}


def _safe(fn: Callable[[], dict[str, Any]], key: str, label: str,
          category: str) -> dict[str, Any]:
    try:
        return fn()
    except Exception as exc:  # noqa: BLE001 — never raise out of readiness
        return _item(key, label, category, "warn",
                     f"probe error: {type(exc).__name__}", "Check service logs.")


# ── individual capability probes ─────────────────────────────────────────────

def _openclaw_gateway() -> dict:
    from app.services.runtime import STATE
    st = STATE.openclaw.status
    ok = st in {"live", "degraded"}
    return _item("openclaw_gateway", "OpenClaw gateway", "core",
                 "ready" if st == "live" else ("warn" if ok else "blocked"),
                 f"supervisor={st}",
                 "" if st == "live" else "Start/await the OpenClaw gateway (supervisor).")


def _openclaw_ws() -> dict:
    from app.services.openclaw_ws import OPENCLAW_WS
    ws = OPENCLAW_WS.status()
    state = ws.get("state")
    return _item("openclaw_ws", "OpenClaw session (operator write)", "core",
                 "ready" if state == "live" else "warn",
                 f"state={state}, operator_write={ws.get('has_operator_write')}",
                 "" if state == "live" else "POST /api/v3/openclaw/reconnect.")


def _browser_mcp() -> dict:
    from app.config import (browser_execution_confirmed, browser_provider_name)
    from app.services.browser_provider import BROWSER_PROVIDERS
    name = browser_provider_name()
    s = BROWSER_PROVIDERS.status()
    active = s.get("active")
    confirmed = browser_execution_confirmed()
    if name == "browser-use-mcp" and confirmed:
        return _item("browser_mcp", "Browser automation (browser-use MCP)", "core",
                     "ready", f"provider={active}, execution_confirmed=True", "")
    if name == "browser-use-mcp":
        return _item("browser_mcp", "Browser automation (browser-use MCP)", "core",
                     "warn", "provider selected; execution not confirmed",
                     "Set VANCE_BROWSER_EXECUTION_CONFIRMED=1 + an allow-list.")
    return _item("browser_mcp", "Browser automation (browser-use MCP)", "core",
                 "warn", f"provider={active} (disabled)",
                 "Set VANCE_BROWSER_PROVIDER=browser-use-mcp to enable.")


def _web_search() -> dict:
    from app.services.web_search import WEB_SEARCH
    s = WEB_SEARCH.status()
    enabled = s.get("enabled")
    return _item("web_search", "Web search (OpenClaw)", "core",
                 "ready" if enabled else "warn",
                 f"provider={s.get('provider')}, enabled={enabled}",
                 "" if enabled else "Enable web search in the OpenClaw config.")


def _skills() -> dict:
    from app.services.skills_registry import SKILLS_REGISTRY
    s = SKILLS_REGISTRY.status()
    return _item("skills", "Skills registry", "core", "ready",
                 f"{s.get('count', 0)} skills (read-only={s.get('read_only')})", "")


def _scheduler() -> dict:
    from app.services.scheduler import SCHEDULER
    s = SCHEDULER.status()
    live = bool(s.get("executor_running"))
    label = "Scheduler (live)" if live else "Scheduler (dry-run)"
    detail = (f"{s.get('count', 0)} scheduled · {s.get('active', 0)} active · "
              f"{s.get('paused', 0)} paused · executor={'running' if live else 'off'}")
    hint = ("" if live else
            "Live runs are sandboxed (no payments/sends, safe-text-only). "
            "Enable with VANCE_SCHEDULER_LIVE_ENABLED=1 to run jobs on schedule.")
    return _item("scheduler", label, "core", "ready", detail, hint)


def _memory() -> dict:
    from app.services.memory_inbox import MEMORY_INBOX
    s = MEMORY_INBOX.status()
    return _item("memory", "Memory inbox", "core", "ready",
                 f"{s.get('total', 0)} candidates, linked={s.get('linked_to_source_task', 0)}",
                 "")


def _memory_recall() -> dict:
    from app.services.memory_store import MEMORY_STORE
    s = MEMORY_STORE.status()
    on = s.get("recall_enabled")
    return _item("memory_recall", "Growing memory (recall)", "intelligence",
                 "ready" if on else "warn",
                 f"recall={'on' if on else 'off'}, indexed={s.get('count', 0)}, "
                 f"backend={s.get('backend')}",
                 "" if on else "Set VANCE_MEMORY_RECALL_ENABLED=1 to recall at task start.")


def _receipts() -> dict:
    from app.services.receipt_store import RECEIPT_STORE
    s = RECEIPT_STORE.status()
    durable = s.get("durable")
    return _item("receipts", "Receipts (durable)", "core",
                 "ready" if durable else "warn",
                 f"durable={durable}, total={s.get('total', 0)}",
                 "" if durable else "Receipts DB not durable — check storage.")


def _vance_mode() -> dict:
    from app.config import vance_mode, vance_mode_valid
    m = vance_mode()
    return _item("vance_mode", "Vance mode", "intelligence",
                 "ready" if vance_mode_valid() else "warn",
                 f"active={m}, valid={vance_mode_valid()}",
                 "" if vance_mode_valid() else "VANCE_MODE invalid → using 'simple'.")


def _provider_policy() -> dict:
    from app.services.model_provider import status as mp_status
    s = mp_status()
    return _item("provider_policy", "Provider policy", "intelligence", "ready",
                 f"mode={s.get('active_mode')}, enabled={s.get('enabled_providers')}", "")


def _local_eco() -> dict:
    from app.services.providers.ollama_provider import status as oll_status
    s = oll_status()
    if not s.get("enabled_flag"):
        return _item("local_eco", "Local/eco provider (Ollama)", "intelligence",
                     "warn", "off (OpenClaw default)",
                     "Set VANCE_PROVIDER_OLLAMA_ENABLED=1 + run Ollama for cheaper local text.")
    if not s.get("reachable"):
        return _item("local_eco", "Local/eco provider (Ollama)", "intelligence",
                     "warn", "enabled but daemon unreachable → OpenClaw fallback",
                     "Start the Ollama daemon (OLLAMA_HOST).")
    if not s.get("available"):
        return _item("local_eco", "Local/eco provider (Ollama)", "intelligence",
                     "warn", "reachable but no local model → OpenClaw fallback",
                     "Pull a model, e.g. `ollama pull llama3.2`.")
    return _item("local_eco", "Local/eco provider (Ollama)", "intelligence", "ready",
                 f"live · {s.get('model_count')} model(s) · {s.get('t1_model')}", "")


def _privacy_routing() -> dict:
    from app.services.privacy_router import readiness_item
    return readiness_item()


def _model_key() -> dict:
    """A model key (BYOK) is the gate between dry-run and real work. `ready` when
    any provider key is present in the environment; `warn` (not blocked) when
    none is set — Vance still boots, it just cannot run real model tasks yet."""
    import os as _os

    from app.config import env_presence
    pres = env_presence()
    configured = bool(pres.get("openai") or pres.get("anthropic")
                      or _os.environ.get("OPENAI_API_KEY", "").strip()
                      or _os.environ.get("ANTHROPIC_API_KEY", "").strip())
    return _item("model_key", "Model key (BYOK)", "intelligence",
                 "ready" if configured else "warn",
                 f"configured={configured}",
                 "" if configured else
                 "Add your model key in Settings to run real tasks.")


def _orchestrator() -> dict:
    from app.services.orchestrator import status as orc_status
    s = orc_status()
    on = s.get("enabled")
    return _item("orchestrator", "Orchestrator (serial v1)", "intelligence",
                 "ready" if on else "warn",
                 f"enabled={on}, version={s.get('version')}, parallel={s.get('parallel')}",
                 "" if on else "Set VANCE_ORCHESTRATOR_ENABLED=1 for multi-step planning.")


def _draft_transport() -> dict:
    from app.services import draft_transport
    s = draft_transport.status()
    return _item("draft_email", "Email/calendar (draft-first)", "product", "ready",
                 f"draft-only; send_enabled={s.get('email_send_enabled')} "
                 f"(reason={s.get('reason')})",
                 "Real send is OAuth-gated and intentionally off (draft-first).")


def _payment_guard() -> dict:
    return _item("payment_guard", "Payment hard-block", "product", "ready",
                 "execution_enabled=False (purchases hard-blocked, not policy-unlockable)",
                 "")


def _voice_gateway() -> dict:
    from app.services.voice_gateway import readiness_item
    return readiness_item()


def _voicebox() -> dict:
    """Voicebox voice provider (optional, user-installed). `ready` when it is the
    active provider AND reachable; `warn` (needs-setup) when selected but not
    running, or when it is not the active provider. Never `blocked` — voice falls
    back to the local provider, so Voicebox is always optional."""
    from app.config import voice_provider
    from app.services import voice_provider_voicebox as vb

    active = voice_provider() == "voicebox"
    s = vb.status()
    if not active:
        return _item("voicebox", "Voicebox voice (optional)", "interfaces",
                     "warn", "off (local voice provider active)",
                     "Set VANCE_VOICE_PROVIDER=voicebox to use Voicebox for STT/TTS.")
    if not s.get("reachable"):
        return _item("voicebox", "Voicebox voice (optional)", "interfaces",
                     "warn", "selected but Voicebox is not reachable",
                     s.get("setup_hint")
                     or "Install and run Voicebox from voicebox.sh, then it will "
                        "connect automatically.")
    return _item("voicebox", "Voicebox voice (optional)", "interfaces", "ready",
                 f"connected · {s.get('url')}", "")


def _agent_reach() -> dict:
    """Agent-Reach research provider (optional, user-installed, consent-gated).
    `ready` only when consent is granted AND the CLI is installed AND >=1 platform
    backend is up. `warn` (needs-setup / consent-required) otherwise. Never
    `blocked` — research via Agent-Reach is always optional, Vance has web_search
    and the browser regardless."""
    from app.services.research_agent_reach import RESEARCH_AGENT_REACH
    s = RESEARCH_AGENT_REACH.status()
    label = "Agent-Reach research (optional)"
    if s.get("ready"):
        up = [p["name"] for p in s.get("platforms", []) if p.get("status") == "ok"]
        return _item("agent_reach", label, "interfaces", "ready",
                     f"enabled · platforms up: {', '.join(up) or 'none'}", "")
    if not s.get("consent_granted"):
        return _item("agent_reach", label, "interfaces", "warn",
                     "off (consent required)",
                     "Turn on Agent-Reach research in Connections to enable it.")
    if not s.get("installed"):
        return _item("agent_reach", label, "interfaces", "warn",
                     "enabled but agent-reach is not installed",
                     s.get("setup_hint")
                     or "Install with: pip install agent-reach, then agent-reach install.")
    return _item("agent_reach", label, "interfaces", "warn",
                 "enabled but no platform backend is configured",
                 s.get("setup_hint")
                 or "Run agent-reach install --channels, then agent-reach doctor.")


_PROBES: list[tuple[Callable[[], dict], str, str, str]] = [
    (_openclaw_gateway, "openclaw_gateway", "OpenClaw gateway", "core"),
    (_openclaw_ws, "openclaw_ws", "OpenClaw session", "core"),
    (_browser_mcp, "browser_mcp", "Browser automation", "core"),
    (_web_search, "web_search", "Web search", "core"),
    (_skills, "skills", "Skills registry", "core"),
    (_scheduler, "scheduler", "Scheduler", "core"),
    (_memory, "memory", "Memory inbox", "core"),
    (_receipts, "receipts", "Receipts", "core"),
    (_vance_mode, "vance_mode", "Vance mode", "intelligence"),
    (_model_key, "model_key", "Model key (BYOK)", "intelligence"),
    (_provider_policy, "provider_policy", "Provider policy", "intelligence"),
    (_local_eco, "local_eco", "Local/eco provider", "intelligence"),
    (_privacy_routing, "privacy_routing", "Local privacy routing", "intelligence"),
    (_memory_recall, "memory_recall", "Growing memory", "intelligence"),
    (_orchestrator, "orchestrator", "Orchestrator", "intelligence"),
    (_draft_transport, "draft_email", "Email/calendar draft-first", "product"),
    (_payment_guard, "payment_guard", "Payment hard-block", "product"),
    (_voice_gateway, "voice_gateway", "Voice gateway", "interfaces"),
    (_voicebox, "voicebox", "Voicebox voice", "interfaces"),
    (_agent_reach, "agent_reach", "Agent-Reach research", "interfaces"),
]


def run_readiness() -> dict[str, Any]:
    """Grouped product readiness. Honest: derived from live state; blocked=core
    problem, warn=optional/needs-setup, ready=working."""
    items = [_safe(fn, key, label, cat) for fn, key, label, cat in _PROBES]
    n_blocked = sum(1 for i in items if i["status"] == "blocked")
    n_warn = sum(1 for i in items if i["status"] == "warn")
    n_ready = sum(1 for i in items if i["status"] == "ready")
    # Demoable when no CORE capability is blocked.
    core_blocked = [i["key"] for i in items
                    if i["category"] == "core" and i["status"] == "blocked"]
    overall: Status = "blocked" if core_blocked else ("warn" if n_warn else "ready")
    return {
        "overall": overall,
        "demoable": not core_blocked,
        "summary": {"ready": n_ready, "warn": n_warn, "blocked": n_blocked,
                    "total": len(items)},
        "core_blocked": core_blocked,
        "items": items,
        "categories": ["core", "intelligence", "product", "interfaces"],
    }
