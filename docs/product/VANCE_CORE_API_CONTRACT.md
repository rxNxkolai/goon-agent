# VANCE_CORE_API_CONTRACT.md

**Status:** Authoritative. `vance-core` MUST serve this contract so the existing `ghost-desktop` frontend keeps working unchanged.
**Captured:** 2026-05-16 from live read-only extraction of `ghost-desktop` (frontend), `ghost-core` (current backend), and the OpenClaw clone.
**Rule:** The goal is to preserve the frontend's ability to talk to the new backend — NOT to preserve old backend internals.

---

## 0. Transport & base URL

- Backend binds **`127.0.0.1:5055`** (see `RUNTIME_NOTES` — :5055 is Hyper-V/WinError-10013 reserved on this machine; deterministic fix in `scripts/`).
- Frontend resolves URL via `src/lib/backendConfig.ts`: `VITE_GHOST_CORE_URL` (pinned `http://localhost:5055`) → Electron `$GHOST_CONFIG_DIR/backend.json` `{url}` → fallback `http://localhost:5055`.
- The Python launcher MUST write `{ "url": "http://127.0.0.1:<port>" }` to `$GHOST_CONFIG_DIR/backend.json` (Windows `%APPDATA%/Ghost/ghost-config/backend.json`). Electron deletes it before each spawn.
- CORS: allow origins `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:5174`, `http://127.0.0.1:5174`, `"null"`; `allow_credentials=true`; methods `GET,POST,PUT,DELETE,OPTIONS`; headers `Content-Type,Authorization,X-Request-ID`. Overridable via `CORS_ORIGINS`.
- Static: serve `/screenshots` from a local screenshots dir.

## 1. Auth model

- Bearer Supabase JWT in `Authorization: Bearer <access_token>`. Supabase project ref `dyxzgpxefuyxgustwtul`; verify RS256/ES256, issuer `${SUPABASE_URL}/auth/v1`, audience `authenticated`, JWKS cached 600s. Return principal `{user_id, email}`.
- **Dev skip-login (MUST support):** when running in dev mode, accept the literal bearer token `dev-token` → principal `{user_id:"dev-user-id", email:"dev@example.com"}`. The frontend `DevAdminPanel` (gated by `VITE_DEV_MODE=true`) writes this fake session. This is the safe Sprint-11 test path.
- 401 body convention: `{"detail":{"error":"invalid_token"|"session_expired","message":"..."}}`. Frontend treats 401 on `/chat` as hard sign-out; pollers degrade gracefully.
- **Auth split (exact):**
  - **PUBLIC (no JWT):** `/health`, `/api/v3/health`, `/api/v3/diagnostics`, `/api/v3/tasks*` (all), `/api/v3/events`, `/api/v3/sessions`, `/api/v3/sessions/heartbeat`, `/api/v3/workflows/triage/{id}`, `/api/v3/settings/drafts_only`, `/api/v3/waitlist` (POST/status/redeem), `POST /api/v3/feedback`, `GET /connect/google/callback`.
  - **JWT REQUIRED:** `/chat`, `/clarify/respond`, `/autonomy/*`, `/plan/execute`, `/tools/execute`, `/stream/*`, `/activity*`, `/api/v3/agents*`, `/api/v3/openclaw/*`, `/api/v3/autonomy/*`, `/connect/google/{start,status,disconnect}`, `/api/skills*`, `/api/presets*`, `/api/v3/metrics/beta`.
  - `useTasksV2` JWT fallback: if no Supabase session it reads `localStorage["ghost_session"].access_token` as Bearer; some v3 task pollers send no auth at all — so **all `/api/v3/tasks*` MUST be public**.

## 2. Health / readiness (Electron + renderer gate)

- **`GET /health`** → `200 {"ok":true,"service":"ghost-core","version":"0.2.0"}` (Electron `waitForBackend` polls this; keep `service:"ghost-core"` for compat — internal rename is out of scope).
- **`GET /api/v3/health`** → `200`:
```json
{ "ok": true, "ts": 0.0, "service": "ghost-core",
  "checks": {
    "api_keys": {"openai": true, "anthropic": true, "hint": null},
    "provider": {"mode":"fallback","active":"...","chain":{}},
    "task_store": {"ok": true, "db_reachable": true},
    "runner": {"running": true, "concurrency": 1, "active_task_ids": []},
    "telemetry": {"calls_24h": 0, "cost_24h_usd": 0.0} } }
```
`ok=false` if no API keys / provider error / task store down. Renderer marks offline after 2 consecutive failures; circuit breaker trips after 3 consecutive or 5/30s.
- **`GET /api/v3/diagnostics`** → `200 {ts, active_count, interrupted_count, env:{openai:bool,anthropic:bool,failover:str,persistent_browser:bool}, telemetry:<summary>, setup_checklist:[{key,severity,message}]}`.

## 3. Core chat / agent loop

### `POST /chat` (JWT)
Request:
```ts
{ message: string, autonomy_mode: "ASK_ALWAYS"|"AUTO_SAFE"|"AUTO_MEDIUM"|"POWER",
  request_id: string,                                  // client UUID, SSE correlation
  model_selection?: {provider?, model?, profile?},
  project_context?: {project_id, project_name, project_instructions, accumulated_context?},
  persona?: {assistant_name?, tone?}, preset_id?: string,
  agent_context?: {id,name,role,description?,tools_allowed?,autonomy_level?,permissions?,style?,system_instructions?},
  attachments?: {filename,content_type,size_bytes,content_text?}[], skill_ids?: string[] }
```
Response `ChatResponse`:
```ts
{ reply: string, request_id?: string|null,
  kind?: "normal"|"plan"|"approval"|"clarify",
  tool_call?: {name, arguments}|null,
  plan?: PlanStep[]|null,
  tool_result?: object|null,
  pending_approval?: {approval_token, tool_name, risk:"high", summary, payload_preview, expires_at}|null,
  activity?: {type,message}[]|null,
  clarify?: {kind:"clarify", clarification_id, message, proposal_summary, missing_fields:string[], field_types?, proposal_preview?, intent?}|null,
  provider_error?: {code,message,provider?,model?,retryable}|null,
  handled_by?: string|null, is_fallback?: boolean|null }
```
`PlanStep = {id,title,tool_name,arguments,risk:"safe"|"medium"|"high",requires_approval:boolean, depends_on?, condition?, status?, retry_count?, max_retries?, output?}`. Frontend branch priority: `tool_call` → `pending_approval` → `clarify` → `plan`. 401 → sign out. 429 → `{"error":"rate_limited","message":"..."}` (limit 60/60s per IP on `/chat*`).

### Other chat-loop routes (JWT)
| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/clarify/respond` | `{clarification_id, decision:"yes"\|"no"\|"submit"\|"cancel", fields?}` | `ChatResponse` |
| POST | `/autonomy/resume` | `{approval_token, approved:boolean}` (alt `{approval_token, decision:"approve"\|"deny"}`) | `ChatResponse` / `AutonomyExecuteResponse` |
| POST | `/autonomy/execute` | `{plan:PlanStep[], original_message?}` | `AutonomyExecuteResponse {request_id,reply,plan?,tool_result?,pending_approval?,activity?}` |
| POST | `/tools/execute` | `{name, arguments}` (also tolerate `{tool_name, arguments}`) | `{ok:boolean, result:object}` (for `gmail_create_draft` include `result.draft_id`) |
| POST | `/plan/execute` | `{plan:PlanStep[], approvals:{[id]:bool}, autonomy_mode}` | `{steps:[{id,tool_name,status:"done"\|"skipped"\|"failed",result?,error?}]}` |

## 4. Streaming (two independent SSE channels, no auth header — EventSource)

### A. Execution stream — `GET /stream/{request_id}`
`request_id` = the UUID sent in `/chat`. Frames: `event: <type>\ndata: <json>\n\n`. Event types: `workflow_started, workflow_completed, workflow_failed, step_started, step_succeeded, step_failed, step_retrying, step_waiting_approval, step_cancelled, step_feedback, agent_reasoning, screenshot_available, browser_state_updated, computer_state_updated, heartbeat`; plus terminal `stream_end` (data `{}`) and `heartbeat` every 15s idle. Each `data` JSON = `ExecutionEvent`:
```
{event_id, timestamp, event_type, request_id, user_id, workflow_id, step_id, tool_name,
 summary, status, risk, retry_count, screenshot_url, current_url, page_title,
 step_index, total_steps, metadata}
```
Polling fallback: `GET /stream/{request_id}/events` → JSON array of buffered events (bound 200/req). Ownership: requester must equal stream owner (register owner in `/chat`), else 403.

### B. Task stream — `GET /api/v3/tasks/{task_id}/stream`
Events: `task` (full task snapshot on init + each revision change), `log` (`{id,ts,level,message,data}`), `complete` (`{status}` then close), `error` (`{message}` then close). Client auto-reconnects with backoff.

## 5. Durable tasks v3 (ALL PUBLIC)

`BackendTask` (epoch **seconds** for *_at):
```
{id, status:"queued"|"running"|"cancelling"|"cancel_requested"|"pause_requested"|"waiting_approval"|"paused"|"cost_capped"|"succeeded"|"failed"|"cancelled"|"interrupted",
 title, description, user_prompt, created_at, updated_at, last_event_at, started_at|null, finished_at|null,
 current_step, total_steps, step_title, retry_count, max_retries, status_reason, result_summary, error_message,
 risk_tier:"low"|"medium"|"high", requires_approval, parent_task_id|null,
 state_json, metadata_json, progress_meta, revision, logs?}
```
`BackendTaskLog = {id:int|null, ts:sec, level:"info"|"warn"|"error"|"debug"|"tool", message, data}`.

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/api/v3/tasks` | `{prompt(1-8192), title?, description?, risk_tier?:"low"\|"medium"\|"high", requires_approval?, metadata?}` | `{ok:true, task}` |
| GET | `/api/v3/tasks` | `?status=<csv>&limit=50&include_active_logs=true&active_log_limit=30` | `{tasks:[task...]}` |
| GET | `/api/v3/tasks/{id}` | `?include_logs=false` | `{task}` (404) |
| GET | `/api/v3/tasks/{id}/logs` | `?limit=200` | `{task_id, logs:[...]}` |
| GET | `/api/v3/tasks/{id}/stream` | — | SSE (§4B) |
| POST | `/api/v3/tasks/{id}/cancel` | — | `{ok:true, task\|null}` |
| POST | `/api/v3/tasks/{id}/pause` | — | `{ok:true, task}` 409 if status∉{running,queued} |
| POST | `/api/v3/tasks/{id}/resume` | — | `{ok:true, task}` 409 if status∉{paused,pause_requested,interrupted} |
| POST | `/api/v3/tasks/{id}/retry` | — | `{ok:true, task}` (404) |
| POST | `/api/v3/tasks/{id}/approve` | — | `{ok:true, task}` (404) |
| DELETE | `/api/v3/tasks/{id}` | — | `{ok:true}` 409 if not terminal |
| GET | `/api/v3/telemetry` | `?since_seconds=86400&group_by=&top_n=0` | telemetry summary |
| GET | `/api/v3/telemetry/by-task/{id}` | — | per-task breakdown |

Telemetry summary: `{since_seconds,total_calls,total_cost_usd,total_tokens_in,total_tokens_out,total_cached_in,cache_hit_ratio,breakdown:[{key,calls,tokens_in,tokens_out,cost_usd,cached_in}],top_expensive:[{task_id,cost_usd,subsystem,started_at}]}`.

Legacy `/api/v2/tasks*` (JWT): keep minimal compat — `{tasks:[{id,title,description,state,created_at(ISO),updated_at(ISO),result,error,metadata,transitions}],count}`.

## 6. Agents v3 (JWT)

`BackendAgent`:
```
{id,user_id,name,role,description,avatar_glyph,accent_hex,status,enabled,archived,is_default,
 tools_allowed:string[], permissions:{can_read_email,can_send_email,can_open_apps,can_browse_web,can_read_files,can_write_files,can_delete_files,can_take_screenshots},
 memory_scope, model_preference, autonomy_level, spending_policy, system_instructions?,
 created_at:sec, updated_at:sec}
```
| Method | Path | Req | Res |
|---|---|---|---|
| GET | `/api/v3/agents` | `?seed_if_empty=true` | `{count, agents:[BackendAgent]}` (seed 6 if empty) |
| POST | `/api/v3/agents` | partial agent | `{agent\|null}` |
| PATCH | `/api/v3/agents/{id}` | partial agent | `{agent\|null}` / `{updated:false}` |
| DELETE | `/api/v3/agents/{id}` | — | `{archived:true,id}` |
| POST | `/api/v3/agents/{id}/default` | — | `{default_agent_id}` |
| POST | `/api/v3/agents/{id}/activity` | `{kind,summary}` | `{ok:true}` |
| GET | `/api/v3/agents/{id}/activity` | `?limit=25` | `{count, items:[{id,agent_id,ts,kind,summary}]}` |

## 7. Approvals (two mechanisms)

- **Native autonomy:** `GET /api/v3/autonomy/pending_approvals` → `{approvals:[{id,task_id,kind:"archive_batch"|"draft"|"generic",payload,created_at}]}`; `POST /api/v3/autonomy/approve/{id}` `{decision:"approve"|"skip", edits?:{body?}}`. Plus chat-loop `/autonomy/resume`.
- **OpenClaw bridge:** `GET /api/v3/openclaw/pending` → `{pending:[{approvalId,requestId,toolName,risk,ageSeconds}]}` (frontend also reads `userId`); `POST /api/v3/openclaw/approve` `{approvalId,approved:boolean,reason:string}` → `{resolved:boolean,message}`.
- 404 → frontend shows "endpoint-missing" (non-fatal); 401 → "unauthorized".

## 8. Google connect (JWT except callback)

`GET /connect/google/start` → `{url}`; `GET /connect/google/callback?code&state` → `text/html`; `GET /connect/google/status` → `{connected,reason,expires_at,scope,account_email}` (`reason ∈ not_connected|revoked_or_insufficient|validation_failed|null`); `POST /connect/google/disconnect` → `{ok:true}`. Scopes include `gmail.send`, `gmail.compose`, `calendar.events`. Redirect `http://localhost:5055/connect/google/callback`.

## 9. Sessions / heartbeat / events / waitlist / activity (PUBLIC unless noted)

- `GET /api/v3/sessions` → `{ts,connected_count,total,connections:[{id,label,connected,status:"active"|"expired"|"needs_login"|"dormant"|"unknown",account|null,last_used|null,reconnect:{method,url}}]}` (connections: gmail, google_calendar, browser).
- `POST /api/v3/sessions/heartbeat` `{session_id,app_version,platform}` → `{ok:true,session_id,ts}`.
- `POST /api/v3/events` single or `{events:[...]≤50}`; valid types: `crash_renderer,crash_main,auth_failure,gmail_api_error,triage_started,triage_completed,triage_cancelled,draft_kept,draft_edited,draft_discarded,approval_granted,approval_denied` → `{ok:true,inserted}`.
- `POST /api/v3/waitlist` / `GET /api/v3/waitlist/status?email` / `POST /api/v3/waitlist/redeem` → `{id?,email,status:"unknown"|"pending"|"accepted"|"declined"|"onboarded",is_founder?,redeemed_invite?}`.
- `GET /activity/recent?limit=50` (JWT) → activity array; `DELETE /activity` → `{ok:true}`.
- `GET /api/v3/workflows/triage/{task_id}` (PUBLIC) → `{status,progress_meta,...}`; `GET/POST /api/v3/settings/drafts_only` → `{drafts_only:bool}`.

## 10. Electron startup expectations (ghost-desktop, must keep working)

- `electron/main.cjs` `startBackend()` spawns `python <ghost-core>/scripts/run_backend.py` (fallback `main.py`), cwd = backend dir, env adds `GHOST_CONFIG_DIR`. Packaged mode dep-check imports `fastapi,uvicorn,anthropic` then `pip install -r requirements.txt`. **Phase 12 changes only this spawn target to vance-core; nothing else.**
- `startOpenClaw()` spawns `node <hardcoded C:\Users\nikol\projects\ghost-claw-integration\openclaw>\openclaw.mjs gateway run --bind loopback --port 18789 --force`. Under vance-core, OpenClaw is owned/supervised by vance-core; Electron's separate spawn becomes redundant (kept harmless or removed in Phase 12, reported).
- Renderer dev = `http://localhost:5173`; preflight gate = `GET /health` 200 within 30s; `backend.json` discovery via `$GHOST_CONFIG_DIR/backend.json`.
- Untouched: appId, `ghost://` protocol, package names, localStorage keys, env var names.

## 11. localStorage keys the frontend depends on (do not rename)

`ghost:settings, ghost:projects, ghost:active_project_id, ghost_onboarded, ghost:chat_history, ghost:active_chat_id, ghost:agents:v1, ghost:agents:activity:v1, ghost:agents:default:v1, ghost:agents:seeded:v1, ghost:agents:backend_synced:v1, ghost:agents:active_route, sb-dyxzgpxefuyxgustwtul-auth-token, ghost:auth:session, ghost_session, ghost_settings, ghost_preset, ghost_tasks_cache_v2, ghost_event_queue, ghost_telemetry_opt_out, ghost_waitlist_passed, ghost_waitlist_email, ghost:last_view, ghost:founder_mode, vance:active-theme-id, ghost_onboarding_v2, ghost_onboarding_step` + sessionStorage `ghost_session_id`.

## 12. Env var names (names only — never print values)

Backend: `SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET, OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, GOOGLE_SCOPES, CORS_ORIGINS, GHOST_CONFIG_DIR, GHOST_PROVIDER_FAILOVER, GHOST_BROWSER_PERSISTENT, GHOST_TRIAGE_DRAFTS_ONLY, GHOST_MAX_COST_PER_TRIAGE, GHOST_FOUNDER_EMAILS`. OpenClaw/bridge: `GHOST_OPENCLAW_BRIDGE, GHOST_OPENCLAW_URL, GHOST_OPENCLAW_TOKEN, GHOST_OPENCLAW_LOOP_LIMIT, GHOST_OPENCLAW_MAX_SECONDS, GHOST_OPENCLAW_TOKEN_BUDGET, GHOST_OPENCLAW_APPROVAL_TIMEOUT_S` + OpenClaw process `OPENCLAW_GATEWAY_TOKEN, OPENCLAW_GATEWAY_PASSWORD`. Frontend: `VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_GHOST_CORE_URL, VITE_DEV_MODE, VITE_APP_VERSION`.
