"""Health + diagnostics routes — exact VANCE_CORE_API_CONTRACT §2 shapes.

All PUBLIC (no auth). `/health` is the Electron preflight gate;
`/api/v3/health` is the renderer readiness/circuit-breaker source;
`/api/v3/diagnostics` feeds the diagnostics UI.

`service` and `version` strings are intentionally kept == ghost-core
(internal-rename ban; tooling/tests may assert on them).
"""

from __future__ import annotations

import time

from fastapi import APIRouter

from app import __version__
from app.config import dev_native_tools_enabled, env_presence
from app.services.openclaw_http import OPENCLAW_HTTP
from app.services.openclaw_ws import OPENCLAW_WS
from app.services.approval_store import APPROVAL_STORE
from app.services.runtime import STATE
from app.services.task_store import TASK_STORE
from app.streaming.hub import HUB

router = APIRouter()

SERVICE_NAME = "ghost-core"  # frontend/tooling compat — do not change here


@router.get("/health")
def health() -> dict:
    return {"ok": True, "service": SERVICE_NAME, "version": __version__}


@router.get("/api/v3/doctor")
def doctor() -> dict:
    """System-readiness check (read-only). PUBLIC like /health — surfaces a
    human-readable pass/warn/fail checklist with remediation hints."""
    from app.services.setup_doctor import run_doctor
    return run_doctor()


@router.get("/api/v3/readiness")
def readiness() -> dict:
    """Product readiness — grouped capability checklist (core/intelligence/
    product) with ready/warn/blocked + action hints. PUBLIC like /doctor;
    read-only, secret-free, no fake ready states."""
    from app.services.readiness import run_readiness
    return run_readiness()


@router.get("/api/v3/health")
def health_v3() -> dict:
    env = env_presence()
    api_keys = {"openai": env["openai"], "anthropic": env["anthropic"], "hint": None}
    if not (env["openai"] or env["anthropic"]):
        api_keys["hint"] = "no LLM provider key configured"

    oc = STATE.openclaw
    provider_mode = "fallback" if (env["openai"] and env["anthropic"]) else (
        "single" if (env["openai"] or env["anthropic"]) else "error"
    )
    checks = {
        "api_keys": api_keys,
        "provider": {
            "mode": provider_mode,
            "active": "anthropic" if env["anthropic"] else ("openai" if env["openai"] else ""),
            "chain": {},
        },
        "task_store": {"ok": True, "db_reachable": True},
        "runner": {
            "running": STATE.runner_running,
            "concurrency": STATE.runner_concurrency,
            "active_task_ids": STATE.active_task_ids,
        },
        "telemetry": {"calls_24h": 0, "cost_24h_usd": 0.0},
        "openclaw": {"status": oc.status, "port": oc.port, "detail": oc.detail},
    }
    ok = bool(env["openai"] or env["anthropic"])
    return {"ok": ok, "ts": time.time(), "service": SERVICE_NAME, "checks": checks}


@router.get("/api/v3/diagnostics")
async def diagnostics() -> dict:
    env = env_presence()
    checklist: list[dict] = []
    if not (env["openai"] or env["anthropic"]):
        checklist.append(
            {"key": "llm_provider", "severity": "error", "message": "No OpenAI/Anthropic key"}
        )
    if not env["supabase"]:
        checklist.append(
            {"key": "supabase", "severity": "warn", "message": "Supabase auth not configured"}
        )
    if STATE.openclaw.status not in {"live", "degraded"}:
        checklist.append(
            {
                "key": "openclaw",
                "severity": "warn",
                "message": f"OpenClaw {STATE.openclaw.status}: {STATE.openclaw.detail}",
            }
        )
    # Additive Vance runtime block (frontend ignores unknown keys; the
    # contract-required fields above are unchanged). No secrets — only
    # presence booleans + redacted, bounded last-errors.
    try:
        oc_http = await OPENCLAW_HTTP.status()
    except Exception as exc:  # noqa: BLE001
        oc_http = {"healthz_ok": False, "error": type(exc).__name__}

    return {
        "ts": time.time(),
        "active_count": len(STATE.active_task_ids),
        "interrupted_count": 0,
        "env": {
            "openai": env["openai"],
            "anthropic": env["anthropic"],
            "failover": "1" if (env["openai"] and env["anthropic"]) else "0",
            "persistent_browser": True,
        },
        "telemetry": STATE.telemetry_summary(86400),
        "setup_checklist": checklist,
        "runtime": {
            "vance_core": {"ok": True, "version": __version__,
                           "service": SERVICE_NAME},
            "openclaw_supervisor": {
                "status": STATE.openclaw.status,
                "port": STATE.openclaw.port,
                "detail": STATE.openclaw.detail,
            },
            "openclaw_http": oc_http,
            "openclaw_ws": OPENCLAW_WS.status(),
            "task_store": TASK_STORE.status(),
            "approval_store": APPROVAL_STORE.status(),
            "memory_inbox": _memory_inbox_status(),
            "scheduler": _scheduler_status(),
            "skills": _skills_status(),
            "skill_layer": _skill_layer_status(),
            "web_search": _web_search_status(),
            "draft_transport": _draft_transport_status(),
            "receipts": _receipts_status(),
            "supabase_jwt": _supabase_jwt_status(),
            "openclaw_warmup": _openclaw_warmup_status(),
            "browser_provider": _browser_provider_status(),
            "browser_approval_policy": _browser_approval_policy(),
            "trust_rules": _trust_rules_status(),
            "browser_cancel": _browser_cancel_status(),
            "payment_policy": {
                "execution_enabled": False,
                "reason": "payment policy engine pending",
                "future_modes": ["strict", "scoped_autonomy", "full_autonomy_with_caps"],
            },
            "approval_policy": _approval_policy_status(),
            "native_fallback": {"enabled_for_dev_only": dev_native_tools_enabled(),
                                "product_routing": False},
            "stream_hub": HUB.status(),
            "last_errors": list(STATE.last_errors),
            "env_presence": env,  # booleans only — never values
            "token_optimization": _token_opt_diag(),
            "vance_mode": _vance_mode_status(),
            "model_provider": _model_provider_status(),
            "local_routing": _local_routing_status(),
            "privacy_routing": _privacy_routing_status(),
            "voice_gateway": _voice_gateway_status(),
            "orchestrator": _orchestrator_status(),
            "memory_store": _memory_store_status(),
            "session_transcripts": _session_transcripts_status(),
            "reflection": _reflection_status(),
            "profile": _profile_status(),
            "openclaw_session": _openclaw_session_diag(),
        },
    }


def _supabase_jwt_status() -> dict:
    from app.services.supabase_jwt import status as _jwt_status
    return _jwt_status()


def _openclaw_warmup_status() -> dict:
    from app.services.openclaw_warmup import WARMUP
    return WARMUP.status()


def _browser_provider_status() -> dict:
    from app.services.browser_provider import BROWSER_PROVIDERS
    return BROWSER_PROVIDERS.status()


def _browser_cancel_status() -> dict:
    from app.services.browser_cancel import BROWSER_CANCEL
    return BROWSER_CANCEL.status()


def _browser_approval_policy() -> dict:
    from app.config import browser_approval_policy
    return browser_approval_policy()


def _trust_rules_status() -> dict:
    from app.services.trust_rules import TRUST_RULES
    return TRUST_RULES.status()


def _approval_policy_status() -> dict:
    from app.services.approval_policy import APPROVAL_POLICY
    return APPROVAL_POLICY.status()


def _memory_inbox_status() -> dict:
    from app.services.memory_inbox import MEMORY_INBOX
    return MEMORY_INBOX.status()


def _scheduler_status() -> dict:
    from app.services.scheduler import SCHEDULER
    return SCHEDULER.status()


def _skills_status() -> dict:
    from app.services.skills_registry import SKILLS_REGISTRY
    return SKILLS_REGISTRY.status()


def _skill_layer_status() -> dict:
    from app.services.skill_layer import SKILL_LAYER
    return SKILL_LAYER.status()


def _web_search_status() -> dict:
    from app.services.web_search import WEB_SEARCH
    return WEB_SEARCH.status()


def _draft_transport_status() -> dict:
    from app.services import draft_transport
    return draft_transport.status()


def _model_provider_status() -> dict:
    from app.services.model_provider import status as _mp_status
    return _mp_status()


def _local_routing_status() -> dict:
    from app.services.local_text import status as _lt_status
    return _lt_status()


def _privacy_routing_status() -> dict:
    from app.services.privacy_router import status as _pr_status
    return _pr_status()


def _orchestrator_status() -> dict:
    from app.services.orchestrator import status as _orc_status
    return _orc_status()


def _voice_gateway_status() -> dict:
    from app.services.voice_gateway import status as _vg_status
    return _vg_status()


def _memory_store_status() -> dict:
    from app.services.memory_store import MEMORY_STORE
    return MEMORY_STORE.status()


def _session_transcripts_status() -> dict:
    from app.services.session_search import status as _st_status
    return _st_status()


def _reflection_status() -> dict:
    from app.services.reflection import status as _r_status
    return _r_status()


def _profile_status() -> dict:
    from app.services.profile import PROFILE
    return PROFILE.status()


def _vance_mode_status() -> dict:
    """Active VanceMode + its provider policy. Honest about invalid config
    (valid=False when VANCE_MODE is unrecognized → safe fallback to simple)."""
    from app.config import VANCE_MODES, vance_mode, vance_mode_raw, vance_mode_valid
    from app.services.model_provider import policy_for_mode
    active = vance_mode()
    policy = policy_for_mode(active)
    return {
        "active": active,
        "valid": vance_mode_valid(),
        "configured_raw": vance_mode_raw(),
        "description": policy.description,
        "policy_summary": policy.summary(),
        "available_modes": list(VANCE_MODES),
    }


def _receipts_status() -> dict:
    from app.services.receipt_builder import status as _r_status
    from app.services.receipt_store import RECEIPT_STORE
    s = dict(_r_status())
    # Durable SQLite snapshot store — honest durable flag.
    store = RECEIPT_STORE.status()
    s["durable_store"] = store
    s["durable"] = bool(store.get("durable"))
    return s


def _openclaw_session_diag() -> dict:
    """OpenClaw agent-loop readiness — no secrets, no raw prompts."""
    from app.services.openclaw_session import OPENCLAW_SESSION

    sess_status = OPENCLAW_SESSION.status()
    last_run = sess_status.get("last_session_run") or {}
    last_event_names: list = last_run.get("observed_event_names", [])
    tool_events = [n for n in last_event_names if "tool" in str(n).lower()]
    sess_status["tool_execution"] = {
        "provider": sess_status.get("model_provider"),
        "model": sess_status.get("selected_model"),
        "transport": "sse",
        "session_tool_ever_observed": any(
            "session.tool" in str(n) or "tool_started" in str(n)
            for n in last_event_names
        ),
        "last_tool_event_count": len(tool_events),
        "last_tool_event_names": tool_events,
        "openai_responses_ws_available": False,
        "function_calling_available": unknown_if_not_observed(last_event_names),
        "anthropic_tools_available": unknown_if_not_observed(last_event_names),
    }
    return sess_status


def unknown_if_not_observed(event_names: list) -> bool | str:
    """Return True/False if confirmed, else 'unknown'."""
    if any("tool_started" in str(n) or "tool_completed" in str(n) for n in event_names):
        return True
    if event_names:
        return False
    return "unknown"


def _token_opt_diag() -> dict:
    """Additive token-optimization diagnostics — no secrets, no raw prompts."""
    from app.services import context_compressor, model_router
    from app.services.budget_guard import BUDGET_GUARD
    from app.services.cost_tracker import COST_TRACKER
    from app.services.prompt_loader import PROMPT_LOADER
    from app.services.tool_output_limiter import status as tol_status

    sess = COST_TRACKER.session()
    return {
        "enabled": True,
        "model_router": model_router.status(),
        "budgets_enabled": True,
        "budget_guard": BUDGET_GUARD.status(),
        "cost_tracker": COST_TRACKER.status(),
        "prompt_templates": PROMPT_LOADER.status(),  # names+versions only
        "context_compressor": context_compressor.status(),
        "tool_output_limiter": tol_status(),
        "estimated_session_cost_usd": sess["estimated_cost_usd"],
        "estimated": True,
        "last_budget_warnings": list(STATE.last_budget_warnings),
        "last_budget_exceeded": list(STATE.last_budget_exceeded),
    }
