/**
 * useActiveTasks — polls /api/v3/tasks for running/paused/cancel_requested
 * tasks every 2 s and exposes a normalized ActiveTask[].
 *
 * Circuit-breaker aware: when backendStatus is "offline" the poll interval
 * doubles up to a max of 30 s so we do not hammer a dead backend.
 *
 * Also fetches per-task progress_meta from the triage workflow endpoint
 * GET /api/v3/workflows/triage/:task_id
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const ACTIVE_STATUSES = "running,pause_requested,paused,cancel_requested";
const POLL_INTERVAL_MS = 2_000;
const BACKOFF_MAX_MS = 30_000;
const REQUEST_TIMEOUT_MS = 6_000;

export type ActiveTaskStatus =
  | "running"
  | "pause_requested"
  | "paused"
  | "cancel_requested";

export type ActiveTaskKind = "triage" | "generic";

export type ActiveTaskPhase =
  | "reading"
  | "classifying"
  | "drafting"
  | "archiving"
  | "finalizing"
  | string;

export interface ActiveTask {
  id: string;
  kind: ActiveTaskKind;
  phase: ActiveTaskPhase;
  reviewed: number;
  total: number;
  draftsReady: number;
  archived: number;
  urgentCount: number;
  costUsd: number;
  elapsedS: number;
  status: ActiveTaskStatus;
}

// ── Internal fetch helpers ─────────────────────────────────────────────────────

interface RawTask {
  id: string;
  status: string;
  metadata_json?: Record<string, unknown>;
}

interface ProgressMeta {
  kind?: string;
  phase?: string;
  reviewed?: number;
  total?: number;
  drafts_ready?: number;
  archived?: number;
  urgent_count?: number;
  cost_usd?: number;
  elapsed_s?: number;
}

interface TriageResponse {
  status?: string;
  progress_meta?: ProgressMeta;
}

async function fetchActiveTasks(): Promise<RawTask[]> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${BACKEND_BASE_URL}/api/v3/tasks?status=${ACTIVE_STATUSES}`,
      { signal: ctrl.signal, headers: { "Content-Type": "application/json" } }
    );
    clearTimeout(tid);
    if (!res.ok) {
      backendStatus.recordFailure("5xx");
      return [];
    }
    backendStatus.recordSuccess();
    const data = (await res.json()) as { tasks?: RawTask[] };
    return data.tasks ?? [];
  } catch (err) {
    clearTimeout(tid);
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    backendStatus.recordFailure(isAbort ? "timeout" : "connect");
    return [];
  }
}

async function fetchTriageMeta(taskId: string): Promise<ProgressMeta> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${BACKEND_BASE_URL}/api/v3/workflows/triage/${encodeURIComponent(taskId)}`,
      { signal: ctrl.signal }
    );
    clearTimeout(tid);
    if (!res.ok) return {};
    const data = (await res.json()) as TriageResponse;
    return data.progress_meta ?? {};
  } catch {
    clearTimeout(tid);
    return {};
  }
}

function normalize(raw: RawTask, meta: ProgressMeta): ActiveTask {
  const kind: ActiveTaskKind =
    meta.kind === "triage" ? "triage" : "generic";

  return {
    id: raw.id,
    kind,
    phase: meta.phase ?? "",
    reviewed: meta.reviewed ?? 0,
    total: meta.total ?? 0,
    draftsReady: meta.drafts_ready ?? 0,
    archived: meta.archived ?? 0,
    urgentCount: meta.urgent_count ?? 0,
    costUsd: meta.cost_usd ?? 0,
    elapsedS: meta.elapsed_s ?? 0,
    status: raw.status as ActiveTaskStatus,
  };
}

// ── Completion event shape ──────────────────────────────────────────────────────

export interface TaskCompletedDetail {
  taskId: string;
  kind: ActiveTaskKind;
  progressMeta: ProgressMeta;
}

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useActiveTasks(): ActiveTask[] {
  const [tasks, setTasks] = useState<ActiveTask[]>([]);
  const delayRef = useRef(POLL_INTERVAL_MS);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track previous statuses to detect transitions to completed
  const prevStatusRef = useRef<Map<string, string>>(new Map());
  // Track last known metas for tasks so we can include them in completion events
  const lastMetaRef = useRef<Map<string, ProgressMeta>>(new Map());

  const poll = useCallback(async () => {
    if (backendStatus.getStatus() === "offline") {
      delayRef.current = Math.min(delayRef.current * 2, BACKOFF_MAX_MS);
      return;
    }

    const raw = await fetchActiveTasks();

    // Detect tasks that just left the active list (potential completions)
    const currentIds = new Set(raw.map((t) => t.id));
    for (const [id, prevStatus] of prevStatusRef.current.entries()) {
      if (!currentIds.has(id) && prevStatus !== "cancel_requested") {
        // Task dropped off active list and was not in cancel flow — fetch final status
        void (async () => {
          try {
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 6_000);
            const res = await fetch(
              `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(id)}`,
              { signal: ctrl.signal }
            );
            clearTimeout(tid);
            if (res.ok) {
              const data = (await res.json()) as { status?: string };
              if (data.status === "completed") {
                const meta = lastMetaRef.current.get(id) ?? {};
                const detail: TaskCompletedDetail = {
                  taskId: id,
                  kind: meta.kind === "triage" ? "triage" : "generic",
                  progressMeta: meta,
                };
                window.dispatchEvent(
                  new CustomEvent("ghost:taskCompleted", { detail })
                );
              }
            }
          } catch {
            // Non-blocking
          }
        })();
      }
    }

    if (raw.length === 0) {
      prevStatusRef.current = new Map();
      setTasks([]);
      delayRef.current = POLL_INTERVAL_MS;
      return;
    }

    // Fetch progress_meta for each active task in parallel
    const metas = await Promise.all(raw.map((t) => fetchTriageMeta(t.id)));
    const normalized = raw.map((t, i) => normalize(t, metas[i]!));

    // Update tracking refs
    const newStatusMap = new Map<string, string>();
    raw.forEach((t, i) => {
      newStatusMap.set(t.id, t.status);
      lastMetaRef.current.set(t.id, metas[i]!);
    });
    prevStatusRef.current = newStatusMap;

    setTasks(normalized);
    delayRef.current = POLL_INTERVAL_MS;
  }, []);

  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      await poll();
      if (cancelled) return;
      timerRef.current = setTimeout(tick, delayRef.current);
    };

    void tick();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [poll]);

  return tasks;
}
