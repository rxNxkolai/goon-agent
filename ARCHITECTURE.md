# Architecture

Vance is a local-first desktop application. The frontend (Electron + React) talks to the backend (Python FastAPI) over loopback only. The backend supervises the OpenClaw runtime for browser and tool execution. Nothing leaves the machine without explicit approval.

---

## Overview

```
ghost-desktop (Electron + React)
        |
        | REST + SSE  (127.0.0.1:5199, loopback only)
        |
vance-core (Python FastAPI)
        |
        | subprocess  (port 18789, loopback)
        |
OpenClaw gateway  (browser, web_search, device-auth, tool execution)
```

The backend and frontend communicate strictly over localhost. There is no cloud relay and no remote API surface.

---

## Backend (vance-core)

Language: Python 3.11+, FastAPI, Uvicorn, SQLite.

Default bind: `127.0.0.1:5199` (configurable). The backend writes its actual URL to `%APPDATA%/Ghost/ghost-config/backend.json` at startup so Electron can discover it.

### Key modules under `vance-core/app/`

```
app/
  main.py              App factory, lifespan hooks, startup sequence.
  config.py            All env-var reads. Single source of truth for flags.
  auth.py              JWT verification (Supabase RS256/ES256) + dev-token bypass.

  routes/
    chat.py            POST /chat, POST /clarify/respond, POST /autonomy/*
    tasks.py           Durable task CRUD + status (all public, no JWT required).
    stream.py          GET /stream/{request_id} and task SSE streams.
    agents.py          Agent registry CRUD.
    approvals.py       Approval queue for native autonomy and OpenClaw bridge.
    tools.py           POST /tools/execute, POST /plan/execute.
    health.py          GET /health (Electron gate) + GET /api/v3/health + diagnostics.
    memory.py          Growing memory store and recall.
    openclaw.py        OpenClaw bridge: pending approvals, approve, status.
    connect/           OAuth connector routes (Google: start, callback, status, disconnect).
    autonomy.py        Autonomy resume, workforce executor, forge, playbooks.
    skills.py          Agent skill registry routes.

  services/
    task_engine.py     Core chat/task execution loop.
    task_store.py      SQLite-backed durable task persistence.
    approval_engine.py Approval queue: 4 verbs (approve, deny, skip, cancel).
    openclaw_supervisor.py  Spawn, health-check, and restart the OpenClaw process.
    openclaw_ws.py     WebSocket client to the OpenClaw gateway.
    openclaw_http.py   HTTP calls to the OpenClaw gateway.
    model_router.py    Provider routing (OpenAI, Anthropic, Ollama, fallback chain).
    budget_guard.py    Per-task token and cost budget enforcement.
    payment_guard.py   Hard block on payment/checkout actions (always on).
    risk_engine.py     Risk classification (safe/medium/high) for proposed actions.
    privacy_classifier.py  Local/cloud routing based on data sensitivity.
    cost_tracker.py    Token and USD cost accumulation per task.
    memory_store.py    FTS5-backed growing memory, recall at task start.
    scheduler_live.py  Scheduled task execution (flag-gated).
    triggers.py        Event-driven trigger engine (flag-gated).
    context_compressor.py  Token budget management via context pruning.
    receipt_store.py   Immutable action receipts (evidence for every tool call).
    skills_registry.py Agent skill and prompt pack management.
    readiness.py       Startup checklist and doctor surface.

  schemas/             Pydantic models for all request/response types.
  storage/             SQLite database files (tasks, memory, receipts).
  streaming/           SSE event emission helpers.
  tools/               Tool implementations (file, browser, search, native, forge).
  skills/              Built-in agent skill markdown packs.
```

### OpenClaw supervision

On startup, `openclaw_supervisor.py` spawns the OpenClaw gateway as a subprocess on port 18789 (loopback). The supervisor monitors it, restarts it on crash, and shuts it down cleanly on exit. Every OpenClaw call passes through the safety spine (risk check, budget guard, approval if required, receipt on completion).

---

## Frontend (ghost-desktop)

Language: TypeScript + React + Tailwind, bundled with Vite, wrapped in Electron.

```
ghost-desktop/
  electron/
    main.cjs           Electron main process. Spawns vance-core via
                       vance-core/scripts/run_backend.py. Polls GET /health
                       until ready (30s timeout). Writes backend.json discovery file.

  src/
    api/               Backend API client (REST calls and SSE subscriptions).
    components/
      views/           Top-level page views (Chat, Tasks, Agents, Approvals,
                       Activity, Settings, Connections, Automations, Workforce,
                       Forge, Trust).
      common/          Shared components (Boo mascot, theme system, layout).
    hooks/             React hooks for task polling, SSE, auth, health monitoring.
    lib/
      backendConfig.ts Backend URL resolution (env var, backend.json, fallback).
    types/             Shared TypeScript types matching the backend schemas.
    App.tsx            Root router and mode/theme context providers.

  scripts/             Build and notarization helpers.
```

The Electron main process writes `ghost-config/backend.json` with the resolved backend URL before rendering starts. The renderer reads this via `backendConfig.ts`.

---

## Data flow

A typical chat request follows this path:

```
1. User types in Chat view
   -> POST /chat (JWT, loopback)

2. vance-core chat.py handler
   -> model_router selects provider (Anthropic, OpenAI, Ollama, or OpenClaw gateway)
   -> task_engine runs the agent loop
   -> risk_engine classifies each proposed action
   -> budget_guard checks token/cost limits

3a. Safe action: executes via openclaw_ws or tools/
    -> receipt_store records the action
    -> SSE events emitted on GET /stream/{request_id}

3b. High-risk action: paused
    -> approval_engine queues an approval
    -> frontend renders approval card (ApprovalQueue view)
    -> user approves or denies
    -> POST /autonomy/resume resumes execution

4. Task completes
   -> result and full receipt tree returned in ChatResponse
   -> ExecutionTimeline view renders the receipt
```

---

## Safety model

Every capability is fronted by the safety layer. Nothing bypasses it.

| Guard | What it does |
|---|---|
| Approval engine | 4-verb queue (approve/deny/skip/cancel) for high-risk and medium-risk actions |
| Payment guard | Hard blocks on payment, checkout, and credential actions regardless of autonomy mode |
| Privacy router | Routes tasks to local models or blocks cloud calls based on data sensitivity |
| Budget guard | Per-task token and USD cost caps; kills the task if exceeded |
| Risk engine | Classifies every proposed action as safe/medium/high before execution |
| Receipt store | Immutable record of every action taken (what, when, result, cost) |
| Loopback-only | Backend binds to 127.0.0.1 only; no remote API surface |
| BYOK | User supplies their own API key; no provider key stored by Vance |

Autonomy modes (`ASK_ALWAYS`, `AUTO_SAFE`, `AUTO_MEDIUM`, `POWER`) set defaults for which actions require approval. The payment guard and loopback constraint are always enforced regardless of mode.

---

## Key directories (annotated)

```
ghost-ai/
  vance-core/
    app/config.py      All env-var flags. Read this first to understand feature gates.
    app/main.py        Startup sequence, lifespan hooks, route registration.
    app/auth.py        JWT path and dev-token bypass.
    app/services/      All business logic lives here.
    app/routes/        HTTP handlers (thin: validate, call service, return schema).
    app/schemas/       Pydantic types. Source of truth for API shapes.
    app/tests/         pytest suite (~700+ tests). Run with: python -m pytest
    app/storage/       SQLite files (gitignored).
    app/skills/        Built-in agent skill packs (markdown).
    app/prompts/       System prompt templates loaded by prompt_loader.py.
    scripts/           run_backend.py (Electron spawn target), alpha_smoke.py.
    .env.example       All env var names with placeholder values. Copy to .env.

  ghost-desktop/
    electron/main.cjs  Electron main: backend spawn, health poll, window lifecycle.
    src/api/           Backend client. Change backend URL in backendConfig.ts.
    src/components/views/  All UI pages.
    src/hooks/         Data-fetching and SSE hooks.

  docs/
    dev/               Agent workflow, test commands, dev handoffs.
    internal/          Build plans, alignment reviews, internal specs.
    product/           API contract (authoritative), provider abstraction spec,
                       frontend/backend compatibility matrix, feature list.
    archive/           Research and planning docs from earlier phases.
```

---

## Notes

- `ghost-core/` was the previous backend. It has been removed. Do not reference it.
- Electron still uses the service name `ghost-core` in the health-check response for compatibility. This is a compat shim and will be renamed in a future sprint.
- The OpenClaw process path is currently hardcoded in `electron/main.cjs`. It will be moved to config in a future sprint.
- The backend URL defaults to port 5055 in older config paths. Port 5199 is the current development default.
