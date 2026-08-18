import { useState, useEffect, useRef, useCallback } from "react";
import { supabase } from "../supabase";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";
import { friendlyError } from "../lib/errorCopy";

const API_BASE = BACKEND_BASE_URL;
const CACHE_KEY = "ghost_tasks_cache_v2";
const POLL_ACTIVE_MS = 3_000;
const POLL_IDLE_MS = 30_000;
const POLL_OFFLINE_MAX_MS = 120_000; // 2 min cap when backend is unreachable
const OFFLINE_AFTER_FAILURES = 2;

export type TaskState =
  | "pending"
  | "running"
  | "waiting_input"
  | "waiting_approval"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled"
  | "deferred";

export interface TaskV2 {
  id: string;
  title: string;
  description?: string;
  state: TaskState;
  /** The backend's own status string (e.g. "cost_capped"), additive so
   *  surfaces can react to states the legacy mapping folds together. */
  raw_status?: string;
  created_at: string;
  updated_at: string;
  result?: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

const ACTIVE_STATES: TaskState[] = ["pending", "running", "waiting_input", "waiting_approval", "blocked"];

// Map Wave-5 backend status → legacy TaskV2 state so TasksView/WorkspaceView
// keep working against the durable SQLite task system without rewrite.
const V3_STATUS_TO_V2: Record<string, TaskState> = {
  queued: "pending",
  running: "running",
  cancelling: "running",
  waiting_approval: "waiting_approval",
  paused: "blocked",
  succeeded: "completed",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "blocked",
  // A budget pause is a blocked state awaiting a human decision — it used
  // to fall through to "pending" and vanish from Home (brief Phase 5).
  cost_capped: "blocked",
};

function projectV3ToV2(raw: unknown): TaskV2[] {
  const out: TaskV2[] = [];
  if (!raw || typeof raw !== "object") return out;
  const tasks = Array.isArray((raw as Record<string, unknown>).tasks)
    ? ((raw as Record<string, unknown>).tasks as Array<Record<string, unknown>>)
    : [];
  for (const t of tasks) {
    const createdAt = typeof t.created_at === "number" ? new Date(t.created_at * 1000).toISOString() : "";
    const updatedAt = typeof t.updated_at === "number" ? new Date(t.updated_at * 1000).toISOString() : "";
    out.push({
      id: String(t.id ?? ""),
      title: String(t.title ?? t.user_prompt ?? "Task"),
      description: typeof t.description === "string" ? t.description : undefined,
      state: V3_STATUS_TO_V2[String(t.status ?? "")] ?? "pending",
      raw_status: typeof t.status === "string" ? t.status : undefined,
      created_at: createdAt,
      updated_at: updatedAt,
      result: typeof t.result_summary === "string" ? t.result_summary : undefined,
      error: typeof t.error_message === "string" ? t.error_message : undefined,
      metadata: (t.metadata_json as Record<string, unknown> | undefined) ?? undefined,
    });
  }
  return out;
}

function normalizeTasks(raw: unknown): TaskV2[] {
  if (Array.isArray(raw)) return raw as TaskV2[];
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.tasks)) return r.tasks as TaskV2[];
    if (Array.isArray(r.items)) return r.items as TaskV2[];
    if (Array.isArray(r.data)) return r.data as TaskV2[];
  }
  return [];
}

// Sprint 10 seed-data cleanup. Drops the legacy "Hey ghost" task and collapses
// duplicate rows that share a title + minute-resolution timestamp.
function sanitizeTasks(tasks: TaskV2[]): TaskV2[] {
  const seen = new Set<string>();
  const out: TaskV2[] = [];
  for (const t of tasks) {
    const title = (t.title ?? "").trim();
    if (!title) continue;
    if (/^hey\s+ghost\b/i.test(title)) continue;
    const minute = (t.created_at ?? "").slice(0, 16); // YYYY-MM-DDTHH:MM
    const key = `${title.toLowerCase()}|${minute}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function readCache(): TaskV2[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const cleaned = sanitizeTasks(normalizeTasks(parsed));
    // Always rewrite the cache with the sanitized list so seed cruft is purged once.
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cleaned)); } catch { /* quota */ }
    return cleaned;
  } catch {
    localStorage.removeItem(CACHE_KEY);
    return [];
  }
}

function writeCache(tasks: TaskV2[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(sanitizeTasks(tasks)));
  } catch {
    // quota exceeded — ignore
  }
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  // Prefer Supabase session token
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    }
  } catch {
    // supabase unavailable
  }
  // Fallback: ghost_session in localStorage
  try {
    const ghostSession = localStorage.getItem("ghost_session");
    if (ghostSession) {
      const parsed = JSON.parse(ghostSession) as { access_token?: string };
      if (parsed.access_token) {
        return { "Content-Type": "application/json", Authorization: `Bearer ${parsed.access_token}` };
      }
    }
  } catch {
    // no-op
  }
  return { "Content-Type": "application/json" };
}

export function useTasksV2() {
  const [tasks, setTasks] = useState<TaskV2[]>(() => readCache());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchingRef = useRef(false);
  const failuresRef = useRef(0);

  const activeCount = tasks.filter((t) => ACTIVE_STATES.includes(t.state)).length;
  const failedCount = tasks.filter((t) => t.state === "failed").length;

  const refresh = useCallback(async () => {
    if (fetchingRef.current) return;
    // Circuit breaker: skip fetch when globally offline.
    if (backendStatus.getStatus() === "offline") {
      const cached = readCache();
      if (cached.length > 0) setTasks(cached);
      setLoading(false);
      return;
    }
    fetchingRef.current = true;
    setLoading(true);
    try {
      const headers = await buildAuthHeaders();
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 7_000);
      // Wave 5.1: source of truth is /api/v3/tasks (durable SQLite).
      // We project the v3 shape to the legacy TaskV2 shape so existing
      // consumers (TasksView, WorkspaceView activeCount) work unchanged.
      const res = await fetch(`${API_BASE}/api/v3/tasks?limit=150`, { headers, signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      const projected = projectV3ToV2(raw);
      const data = sanitizeTasks(normalizeTasks(projected));
      setTasks(data);
      writeCache(data);
      setError(null);
      failuresRef.current = 0;
      backendStatus.recordSuccess();
    } catch (err) {
      setError(friendlyError(err, "tasks"));
      failuresRef.current += 1;
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      backendStatus.recordFailure(isAbort ? "timeout" : "connect");
      // Load from cache on failure — already in state from init, just ensure fresh read
      const cached = readCache();
      if (cached.length > 0) setTasks(cached);
    } finally {
      setLoading(false);
      fetchingRef.current = false;
    }
  }, []);

  // Polling loop — interval depends on whether there are active tasks
  useEffect(() => {
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled) return;
      // If backend looks offline, back off exponentially to cap. Recovers
      // immediately on the next successful response (failuresRef resets).
      const offline = failuresRef.current >= OFFLINE_AFTER_FAILURES;
      const base = activeCount > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS;
      const delay = offline
        ? Math.min(base * Math.pow(2, failuresRef.current - 1), POLL_OFFLINE_MAX_MS)
        : base;
      timerRef.current = setTimeout(async () => {
        await refresh();
        scheduleNext();
      }, delay);
    };

    // Initial fetch then start loop
    void refresh().then(scheduleNext);

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // activeCount intentionally excluded — we rebuild the loop via dependency on refresh only.
    // The loop reads the latest activeCount from the closure via tasks state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  // Reschedule when activeCount changes (to switch poll interval)
  const prevActiveCountRef = useRef(activeCount);
  useEffect(() => {
    if (prevActiveCountRef.current !== activeCount) {
      prevActiveCountRef.current = activeCount;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
  }, [activeCount]);

  const cancelTask = useCallback(
    async (id: string) => {
      const headers = await buildAuthHeaders();
      await fetch(`${API_BASE}/api/v3/tasks/${id}/cancel`, { method: "POST", headers });
      await refresh();
    },
    [refresh],
  );

  // Retry re-dispatches: the backend creates a NEW task (fresh id) carrying
  // the old prompt + metadata; the old task stays terminal. Returns the new
  // task id so the caller can open it, or null if the re-dispatch was refused.
  const retryTask = useCallback(
    async (id: string): Promise<string | null> => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`${API_BASE}/api/v3/tasks/${id}/retry`, { method: "POST", headers });
      let newId: string | null = null;
      try {
        const body = (await res.json()) as { task?: { id?: string } };
        newId = body.task?.id ?? null;
      } catch { /* non-JSON: leave null */ }
      await refresh();
      return newId;
    },
    [refresh],
  );

  const dismissTask = useCallback(
    async (id: string) => {
      const headers = await buildAuthHeaders();
      await fetch(`${API_BASE}/api/v3/tasks/${id}`, { method: "DELETE", headers });
      await refresh();
    },
    [refresh],
  );

  // G11 part 2 (2026-04-26): bulk-dismiss every failed task on screen so
  // testers can clear the slate after the boot-time auto-archive runs but
  // they still see older failures piling up. Fires DELETEs sequentially
  // to avoid hammering the runner.
  const dismissAllFailed = useCallback(
    async () => {
      const headers = await buildAuthHeaders();
      const failed = tasks.filter((t) => t.state === "failed");
      for (const t of failed) {
        try {
          await fetch(`${API_BASE}/api/v3/tasks/${t.id}`, { method: "DELETE", headers });
        } catch {
          /* swallow per-task errors so one failure doesn't abort the sweep */
        }
      }
      await refresh();
    },
    [tasks, refresh],
  );

  return {
    tasks,
    loading,
    error,
    refresh,
    cancelTask,
    retryTask,
    dismissTask,
    dismissAllFailed,
    activeCount,
    failedCount,
  };
}
