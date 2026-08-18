"""Vance Core FastAPI application.

Vance-owned contract layer over a supervised OpenClaw runtime. This
module wires cross-cutting concerns (CORS, /chat rate limit, typed
errors, secret-redacted logging) and mounts routers. Feature routers
are added phase by phase; the app boots and serves the health contract
from Phase 1 onward.
"""

from __future__ import annotations

import logging
import time
from collections import defaultdict, deque

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.config import ENV_FILE_USED, cors_origins, is_dev_mode
from app.services import secret_redactor
from app.services.openclaw_supervisor import SUPERVISOR
from app.services.openclaw_ws import OPENCLAW_WS
from app.routes import (
    activity as activity_routes,
    agents as agents_routes,
    approvals as approvals_routes,
    browser as browser_routes,
    chat as chat_routes,
    connectors as connectors_routes,
    desktop as desktop_routes,
    forge as forge_routes,
    health as health_routes,
    llm as llm_routes,
    memory as memory_routes,
    openclaw as openclaw_routes,
    orchestrator as orchestrator_routes,
    playbooks as playbooks_routes,
    profile as profile_routes,
    schedule as schedule_routes,
    search as search_routes,
    settings as settings_routes,
    skills as skills_routes,
    skill_layer as skill_layer_routes,
    stream as stream_routes,
    tasks as tasks_routes,
    text as text_routes,
    agent_design as agent_design_routes,
    tools as tools_routes,
    triggers as triggers_routes,
    trust as trust_routes,
    v1_openai as v1_openai_routes,
    voice as voice_routes,
    workforce as workforce_routes,
    import_packs as import_packs_routes,
    marketplace as marketplace_routes,
    context_scan as context_scan_routes,
    sessions as sessions_routes,
)

secret_redactor.install(logging.INFO)
log = logging.getLogger("vance-core")

app = FastAPI(title="Vance Core", version=__version__)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Request-ID"],
)

# --- /chat sliding-window rate limit: 60 req / 60s per client IP -------------
_RL_WINDOW = 60.0
_RL_MAX = 60
_rl_hits: dict[str, deque[float]] = defaultdict(deque)


@app.middleware("http")
async def rate_limit_chat(request: Request, call_next):
    if request.url.path.startswith("/chat"):
        ip = request.client.host if request.client else "unknown"
        now = time.time()
        hits = _rl_hits[ip]
        while hits and now - hits[0] > _RL_WINDOW:
            hits.popleft()
        if len(hits) >= _RL_MAX:
            return JSONResponse(
                status_code=429,
                content={"error": "rate_limited", "message": "Too many requests. Please slow down."},
            )
        hits.append(now)
    return await call_next(request)


@app.exception_handler(Exception)
async def unhandled(_request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"error": "internal_error", "message": "Something went wrong. Please try again."},
    )


@app.on_event("startup")
async def _startup() -> None:
    log.info(
        "Vance Core %s starting (dev_mode=%s, env_file=%s)",
        __version__,
        is_dev_mode(),
        "loaded" if ENV_FILE_USED else "none",
    )
    try:
        await SUPERVISOR.start()  # best-effort; degraded state is non-fatal
    except Exception:
        log.exception("OpenClaw supervisor start failed (continuing degraded)")
    try:
        await OPENCLAW_WS.start()  # best-effort; never blocks boot
    except Exception:
        log.exception("OpenClaw WS start failed (continuing degraded)")
    try:
        # Cold-start warm-up — disabled by default, flag-gated, background-only.
        # schedule() returns immediately and only spends a model call when
        # VANCE_OPENCLAW_WARMUP_ENABLED is truthy.
        from app.services.openclaw_warmup import WARMUP
        WARMUP.schedule()
    except Exception:
        log.exception("OpenClaw warm-up schedule failed (non-fatal)")
    try:
        # Select the browser provider from config (default: disabled).
        from app.services.browser_use_provider import select_browser_provider_from_config
        select_browser_provider_from_config()
    except Exception:
        log.exception("browser provider selection failed (non-fatal)")
    try:
        # Blackbox restart sweep FIRST: stale `running` tasks from the prior
        # process must be marked interrupted BEFORE any live executor starts,
        # or a due fire at boot could create a fresh task that the sweep then
        # falsely interrupts (Codex review finding, Gate 2).
        from app.services.task_store import TASK_STORE
        n = TASK_STORE.mark_interrupted_running()
        if n > 0:
            log.info("marked %d in-flight tasks interrupted after restart", n)
    except Exception:
        log.exception("task store restart sweep failed (non-fatal)")
    try:
        # Nightshift dispatch: register the app loop so the scheduler/trigger
        # poller THREADS can hand scoped fires to the async task engine.
        import asyncio as _aio

        from app.services.run_automation import register_loop
        register_loop(_aio.get_running_loop())
    except Exception:
        log.exception("run_automation loop registration failed (non-fatal)")
    try:
        # Live scheduler executor — starts ONLY when VANCE_SCHEDULER_LIVE_ENABLED
        # is set; otherwise inert (scheduler stays pure dry-run). Sandboxed:
        # no payment, no real sends, safe-text-only.
        from app.services.scheduler_live import LIVE_EXECUTOR
        LIVE_EXECUTOR.start()
    except Exception:
        log.exception("scheduler live executor start failed (non-fatal)")
    try:
        # Trigger engine. Starts ONLY when VANCE_TRIGGERS_LIVE_ENABLED is set;
        # otherwise inert (triggers stay pure dry-run). Sandboxed: no payment,
        # no real sends, safe-text-only; actions deferred to approval.
        from app.services.triggers import TRIGGER_ENGINE
        TRIGGER_ENGINE.start()
    except Exception:
        log.exception("trigger engine start failed (non-fatal)")
    # (Blackbox restart sweep runs FIRST above, before any executor starts.)


@app.on_event("shutdown")
async def _shutdown() -> None:
    log.info("Vance Core shutting down")
    try:
        from app.services.scheduler_live import LIVE_EXECUTOR
        LIVE_EXECUTOR.stop()
    except Exception:
        log.exception("scheduler live executor stop error")
    try:
        from app.services.triggers import TRIGGER_ENGINE
        TRIGGER_ENGINE.stop()
    except Exception:
        log.exception("trigger engine stop error")
    try:
        await OPENCLAW_WS.stop()
    except Exception:
        log.exception("OpenClaw WS stop error")
    try:
        await SUPERVISOR.stop()
    except Exception:
        log.exception("OpenClaw supervisor stop error")


app.include_router(health_routes.router)
app.include_router(chat_routes.router)
app.include_router(stream_routes.router)
app.include_router(tasks_routes.router)
app.include_router(agents_routes.router)
app.include_router(approvals_routes.router)
app.include_router(approvals_routes.approvals_router)
app.include_router(openclaw_routes.router)
app.include_router(tools_routes.router)
app.include_router(memory_routes.router)
app.include_router(browser_routes.router)
app.include_router(schedule_routes.router)
app.include_router(skills_routes.router)
app.include_router(skill_layer_routes.router)
app.include_router(search_routes.router)
app.include_router(settings_routes.router)
app.include_router(llm_routes.router)
# Prompt-assist composer text transforms (POST /api/v3/text/transform). Thin,
# synchronous, on-device-only text rewrites; honest no_local_model when no local
# model is reachable. NOT the task/agent loop; never auto-sends.
app.include_router(text_routes.router)
# Agent design (Vance authoring its own agents): POST /api/v3/agents/design.
# Local-model-only; honest no_local_model; returns a validated spec, never
# persists or runs anything. Conservative autonomy + no granted permissions.
app.include_router(agent_design_routes.router)
app.include_router(orchestrator_routes.router)
app.include_router(trust_routes.router)
app.include_router(profile_routes.router)
# OpenAI-compatible /v1 surface (Voice Gateway). Default-OFF: the protected
# endpoint 404s until VANCE_API_SERVER_ENABLED is set. Its OWN api-server-key
# bearer guards it (NOT require_principal).
app.include_router(v1_openai_routes.router)
# Autonomy scaffolding routers (connectors, triggers, playbooks, activity,
# workforce, forge). Honest posture: dry-run / sandbox / not-configured states.
app.include_router(connectors_routes.router)
app.include_router(triggers_routes.router)
app.include_router(playbooks_routes.router)
app.include_router(activity_routes.router)
app.include_router(workforce_routes.router)
app.include_router(import_packs_routes.router)
app.include_router(marketplace_routes.router)
app.include_router(context_scan_routes.router)
app.include_router(sessions_routes.router)
app.include_router(forge_routes.router)
app.include_router(desktop_routes.router)
# Voice push-to-talk (T2c): /ws/voice, /api/v3/voice/tts, /api/v3/voice/status.
# Honest gating: 503 when faster-whisper/kokoro-onnx deps absent or models not downloaded.
app.include_router(voice_routes.router)
# Phase 6+ routers (google, sessions, events, waitlist, activity, skills,
# presets, plan executor, native resume) mount in later phases.
