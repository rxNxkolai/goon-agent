/**
 * backendTasks — Wave 5 client for /api/v3/tasks.
 *
 * This replaces nothing; it is the bridge that lets the frontend drive the
 * durable, background-runner-backed task system in ghost-core. Long-running
 * operator work should go through this path so it survives:
 *   - the 180-second /chat ceiling
 *   - frontend refresh
 *   - backend restart (interrupted state)
 *
 * Chat (/chat) is still used for short, conversational turns.
 *
 * Wave 6: augmented with circuit-breaker integration (backendStatus),
 * AbortController timeout (7 s), typed BackendConnectError, and console
 * suppression for repeat connect failures while already offline.
 */

import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const API_BASE = BACKEND_BASE_URL;

// ── Typed error for connection failures ──────────────────────────────────────

export class BackendConnectError extends Error {
  readonly kind = "connect" as const;
  constructor(cause?: unknown) {
    super("Vance Core is not reachable");
    this.name = "BackendConnectError";
    if (cause instanceof Error) this.cause = cause;
  }
}

/** Request timeout in ms — protects against hung sockets. */
const REQUEST_TIMEOUT_MS = 7_000;

export type BackendTaskStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";

export type BackendTaskRiskTier = "low" | "medium" | "high";

export interface BackendTask {
  id: string;
  status: BackendTaskStatus;
  title: string;
  description: string;
  user_prompt: string;
  created_at: number;
  updated_at: number;
  last_event_at: number;
  started_at: number | null;
  finished_at: number | null;
  current_step: number;
  total_steps: number;
  step_title: string;
  retry_count: number;
  max_retries: number;
  status_reason: string;
  result_summary: string;
  error_message: string;
  risk_tier: BackendTaskRiskTier;
  requires_approval: boolean;
  parent_task_id: string | null;
  state_json: Record<string, unknown>;
  metadata_json: Record<string, unknown>;
  revision: number;
  logs?: BackendTaskLog[];
}

export interface BackendTaskLog {
  id: number | null;
  ts: number;
  level: string;
  message: string;
  data: Record<string, unknown>;
}

export interface EnqueueTaskInput {
  prompt: string;
  title?: string;
  description?: string;
  risk_tier?: BackendTaskRiskTier;
  requires_approval?: boolean;
  metadata?: Record<string, unknown>;
}

export interface TelemetrySummary {
  since_seconds: number;
  total_calls: number;
  total_cost_usd: number;
  total_tokens_in: number;
  total_tokens_out: number;
  total_cached_in: number;
  cache_hit_ratio: number;
  breakdown: Array<{
    key: string;
    calls: number;
    tokens_in: number;
    tokens_out: number;
    cost_usd: number;
    cached_in: number;
  }>;
  top_expensive: Array<{
    task_id: string | null;
    cost_usd: number;
    subsystem: string;
    started_at: number;
  }>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      ...init,
    });
  } catch (err) {
    clearTimeout(tid);
    // Distinguish abort (timeout) from connection refused
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    const kind = isAbort ? "timeout" : "connect";
    const alreadyOffline = backendStatus.getStatus() === "offline";
    if (!alreadyOffline) {
      console.error("[ghost] Backend request failed:", path, err);
    }
    backendStatus.recordFailure(kind);
    throw new BackendConnectError(err);
  }

  clearTimeout(tid);

  if (!res.ok) {
    let detail = "";
    try {
      detail = await res.text();
    } catch {
      /* ignore */
    }
    backendStatus.recordFailure("5xx");
    throw new Error(`HTTP ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ""}`);
  }

  backendStatus.recordSuccess();
  return (await res.json()) as T;
}

export async function enqueueBackendTask(
  input: EnqueueTaskInput
): Promise<BackendTask> {
  const { task } = await request<{ task: BackendTask }>("/api/v3/tasks", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return task;
}

export async function listBackendTasks(opts?: {
  status?: BackendTaskStatus[] | BackendTaskStatus;
  limit?: number;
}): Promise<BackendTask[]> {
  const params = new URLSearchParams();
  if (opts?.status) {
    const list = Array.isArray(opts.status) ? opts.status : [opts.status];
    params.set("status", list.join(","));
  }
  if (opts?.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  const { tasks } = await request<{ tasks: BackendTask[] }>(
    `/api/v3/tasks${qs ? `?${qs}` : ""}`
  );
  return tasks;
}

export async function getBackendTask(
  id: string,
  opts?: { includeLogs?: boolean }
): Promise<BackendTask> {
  const qs = opts?.includeLogs ? "?include_logs=true" : "";
  const { task } = await request<{ task: BackendTask }>(
    `/api/v3/tasks/${encodeURIComponent(id)}${qs}`
  );
  return task;
}

export async function getBackendTaskLogs(
  id: string,
  limit = 200
): Promise<BackendTaskLog[]> {
  const { logs } = await request<{ logs: BackendTaskLog[] }>(
    `/api/v3/tasks/${encodeURIComponent(id)}/logs?limit=${limit}`
  );
  return logs;
}

export async function cancelBackendTask(id: string): Promise<BackendTask | null> {
  const res = await request<{ ok: boolean; task: BackendTask | null }>(
    `/api/v3/tasks/${encodeURIComponent(id)}/cancel`,
    { method: "POST" }
  );
  return res.task;
}

export async function retryBackendTask(id: string): Promise<BackendTask> {
  const { task } = await request<{ ok: boolean; task: BackendTask }>(
    `/api/v3/tasks/${encodeURIComponent(id)}/retry`,
    { method: "POST" }
  );
  return task;
}

export async function approveBackendTask(id: string): Promise<BackendTask> {
  const { task } = await request<{ ok: boolean; task: BackendTask }>(
    `/api/v3/tasks/${encodeURIComponent(id)}/approve`,
    { method: "POST" }
  );
  return task;
}

export async function deleteBackendTask(id: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/v3/tasks/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export async function getTelemetrySummary(sinceSeconds = 86400): Promise<TelemetrySummary> {
  return request<TelemetrySummary>(
    `/api/v3/telemetry?since_seconds=${sinceSeconds}`
  );
}

/**
 * Subscribe to a single task's event stream. Returns a cleanup function.
 * Automatically reconnects on transient disconnects.
 */
export function streamBackendTask(
  id: string,
  handlers: {
    onTask?: (task: BackendTask) => void;
    onLog?: (log: BackendTaskLog) => void;
    onComplete?: (status: BackendTaskStatus) => void;
    onError?: (err: Error) => void;
  }
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let retryDelay = 1000;
  const maxRetryDelay = 30_000;

  const connect = () => {
    if (closed) return;
    try {
      es = new EventSource(
        `${API_BASE}/api/v3/tasks/${encodeURIComponent(id)}/stream`
      );
      es.addEventListener("task", (ev: MessageEvent) => {
        try {
          handlers.onTask?.(JSON.parse(ev.data) as BackendTask);
          retryDelay = 1000;
        } catch (err) {
          handlers.onError?.(err as Error);
        }
      });
      es.addEventListener("log", (ev: MessageEvent) => {
        try {
          handlers.onLog?.(JSON.parse(ev.data) as BackendTaskLog);
        } catch (err) {
          handlers.onError?.(err as Error);
        }
      });
      es.addEventListener("complete", (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data) as { status: BackendTaskStatus };
          handlers.onComplete?.(data.status);
          es?.close();
          es = null;
        } catch {
          /* ignore */
        }
      });
      es.onerror = () => {
        if (closed) return;
        es?.close();
        es = null;
        // Exponential backoff reconnect
        setTimeout(() => {
          if (!closed) connect();
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, maxRetryDelay);
      };
    } catch (err) {
      handlers.onError?.(err as Error);
    }
  };

  connect();
  return () => {
    closed = true;
    es?.close();
    es = null;
  };
}
