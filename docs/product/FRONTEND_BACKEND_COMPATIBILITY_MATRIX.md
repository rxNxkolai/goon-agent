# FRONTEND_BACKEND_COMPATIBILITY_MATRIX.md

Frontend hook/service → route → old ghost-core behavior → new vance-core route → implemented? → test command.
Status legend: `SPEC` = contract captured, not yet implemented in vance-core; `DONE` = implemented + verified; `WIP` = partial.
Test base: `B=http://127.0.0.1:5055`. Auth: dev uses `Authorization: Bearer dev-token`.

| Frontend caller | Route | Old behavior | vance-core plan | Status | Test |
|---|---|---|---|---|---|
| Electron `waitForBackend` / `backendStatus` | `GET /health` | `{ok,service:"ghost-core",version:"0.2.0"}` | identical (keep `service:"ghost-core"`) | SPEC | `curl $B/health` |
| `useBackendHealth` | `GET /api/v3/health` | structured checks | same shape, vance providers/runner/openclaw | SPEC | `curl $B/api/v3/health` |
| `useTelemetry`, diagnostics | `GET /api/v3/diagnostics` | env+telemetry+checklist | same | SPEC | `curl $B/api/v3/diagnostics` |
| `useChat.onSend` | `POST /chat` | plan/approval/clarify/tool ChatResponse | Vance task engine → ChatResponse, request_id correlates SSE | SPEC | `curl -XPOST $B/chat -H 'Authorization: Bearer dev-token' -H 'Content-Type: application/json' -d '{"message":"open notepad","autonomy_mode":"ASK_ALWAYS","request_id":"t1"}'` |
| `useExecutionStream` | `GET /stream/{rid}` | SSE 15-event taxonomy | same taxonomy, normalized from OpenClaw events | SPEC | `curl -N $B/stream/t1` |
| `useChat.onApprove/onSendDraft` | `POST /tools/execute` | `{ok,result}` | route via tool registry → OpenClaw | SPEC | `curl -XPOST $B/tools/execute -H 'Authorization: Bearer dev-token' -d '{"name":"noop","arguments":{}}'` |
| `useChat.onRunPlan` | `POST /plan/execute` | `{steps:[...]}` | Vance plan executor | SPEC | — |
| `useChat.onResumeApproval` | `POST /autonomy/resume` | ChatResponse | approval_engine resume | SPEC | — |
| `useChat.onClarifyRespond` | `POST /clarify/respond` | ChatResponse | clarify resolver | SPEC | — |
| `useBackendTasks`/`useTasksV2`/`useActiveTasks`/`useBackendTaskEngine` | `/api/v3/tasks*` (PUBLIC) | durable sqlite task queue | Vance task_store, identical shapes/statuses | SPEC | `curl $B/api/v3/tasks` |
| `backendTasks` task stream | `GET /api/v3/tasks/{id}/stream` | SSE task/log/complete/error | same | SPEC | — |
| `useTelemetrySummary` | `GET /api/v3/telemetry` | summary | cost_tracker | SPEC | `curl "$B/api/v3/telemetry?since_seconds=86400"` |
| `useAgents`/`agentsApi` | `/api/v3/agents*` (JWT) | sqlite persona records, 6 seeds | Vance agent registry → BackendAgent shape, 6 seeds | SPEC | `curl $B/api/v3/agents -H 'Authorization: Bearer dev-token'` |
| `usePendingApprovals` | `/api/v3/autonomy/pending_approvals`, `/approve/{id}` | native approvals | approval_engine native path | SPEC | `curl $B/api/v3/autonomy/pending_approvals -H 'Authorization: Bearer dev-token'` |
| `useBridgeApprovals` | `/api/v3/openclaw/pending`, `/approve` | OpenClaw bridge (dead while off) | LIVE: bridge always on via supervisor | SPEC | `curl $B/api/v3/openclaw/pending -H 'Authorization: Bearer dev-token'` |
| `useGoogle` | `/connect/google/{start,callback,status,disconnect}` | OAuth | same, draft-first | SPEC | `curl $B/connect/google/status -H 'Authorization: Bearer dev-token'` |
| `useSessions` | `GET /api/v3/sessions` | gmail/calendar/browser conns | aggregate (Google + OpenClaw browser) | SPEC | `curl $B/api/v3/sessions` |
| `useSessionHeartbeat` | `POST /api/v3/sessions/heartbeat` | `{ok}` | accept+store | SPEC | — |
| `eventLogger` | `POST /api/v3/events` | `{ok,inserted}` | accept batch ≤50 | SPEC | — |
| `useActivityFeed`/`getActivity` | `/activity/recent`, `DELETE /activity` (JWT) | activity array | task/event-derived feed | SPEC | `curl "$B/activity/recent?limit=50" -H 'Authorization: Bearer dev-token'` |
| `waitlist` | `/api/v3/waitlist*` | waitlist/invite | minimal compat (founder = dev@example.com) | SPEC | `curl "$B/api/v3/waitlist/status?email=dev@example.com"` |
| `useActiveTasks` triage | `GET /api/v3/workflows/triage/{id}` | triage progress | task progress_meta passthrough | SPEC | — |
| settings | `GET/POST /api/v3/settings/drafts_only` | env toggle | Vance setting (default ON) | SPEC | `curl $B/api/v3/settings/drafts_only` |
| skills/presets | `/api/skills*`, `/api/presets*` (JWT) | sqlite | minimal compat | SPEC | — |

**Compatibility decisions (renamed/changed routes):** none renamed — vance-core mirrors every path/shape verbatim. `service:"ghost-core"` and `version:"0.2.0"` strings in `/health` are KEPT (internal-rename ban; frontend does not branch on them but tooling/tests may). The bridge moves from "wired but OFF" to "always supervised + ON" — this is the only behavioral change and it is additive (endpoints previously returning empty now return live data). Any required tiny frontend fix will be reported, not silently made.
