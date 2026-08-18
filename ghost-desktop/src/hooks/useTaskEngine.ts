/**
 * useTaskEngine — Vance's client-side operator task engine.
 *
 * Purpose: make every user action a first-class **Task** with its own
 * lifecycle, progress, logs, risk level, and persistence.
 *
 * Why it matters: before this, a "task" was a chat turn that lived and died
 * with the in-memory useChat state. A page refresh lost everything. No retry,
 * no recovery, no list of what Vance has been doing. Now:
 *
 *   • every user prompt produces a LocalTask stored in localStorage
 *   • live progress is driven by useExecutionStream step events
 *   • tasks survive frontend refresh (status: interrupted → retry CTA)
 *   • approvals pending / failures / completions all queryable
 *   • cancel / retry / pause are first-class actions
 *   • stale "running" tasks are marked interrupted on boot
 *
 * Storage: localStorage key `ghost:task_log_v1`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyPrompt, type RiskLevel } from "../data/taskRisk";

const STORAGE_KEY = "ghost:task_log_v1";
const MAX_STORED_TASKS = 120;           // hard cap to keep localStorage tiny
const STALE_RUNNING_MS = 15 * 60_000;   // tasks "running" older than 15 min are considered interrupted
const MAX_LOGS_PER_TASK = 80;

/* ── Types ─────────────────────────────────────────────────────────────── */

export type TaskStatus =
  | "queued"
  | "running"
  | "cancelling"
  | "waiting_approval"
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";

export type TaskLogLevel = "info" | "step" | "retry" | "recovery" | "warning" | "error";

export type TaskLog = {
  id: string;
  ts: number;
  level: TaskLogLevel;
  message: string;
  tool?: string;
  /** Wave 5.2 rich-timeline extras (optional; absent on legacy logs). */
  kind?: "plan" | "action" | "observation" | "wait" | "success" | "failure" | "stalled" | "note";
  phase?: string;
  duration_ms?: number;
  data?: Record<string, unknown>;
};

export type LocalTask = {
  id: string;
  title: string;
  prompt: string;
  status: TaskStatus;
  riskLevel: RiskLevel;
  progress: number;                  // 0..100
  currentStep?: string;
  logs: TaskLog[];
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  resultSummary?: string;
  failureReason?: string;
  recoverable?: boolean;
  parentChatId?: string | null;
  requestId?: string | null;
  toolName?: string | null;
  presetId?: string | null;
};

/* ── Helpers ───────────────────────────────────────────────────────────── */

function genId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function deriveTitle(prompt: string): string {
  const t = prompt.trim().replace(/\s+/g, " ");
  if (t.length <= 72) return t;
  return t.slice(0, 70) + "…";
}

function loadTasks(): LocalTask[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as LocalTask[];
  } catch {
    return [];
  }
}

function saveTasks(tasks: LocalTask[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks.slice(0, MAX_STORED_TASKS)));
  } catch {
    /* quota — ignore */
  }
}

/** On boot: any task in "running"/"waiting_approval"/"queued" that's been in that state
 *  longer than STALE_RUNNING_MS is marked interrupted with a retry CTA. */
function recoverStaleTasks(tasks: LocalTask[]): LocalTask[] {
  const now = Date.now();
  return tasks.map((t) => {
    const pivot = t.startedAt ?? t.createdAt;
    const active = t.status === "running" || t.status === "queued" || t.status === "waiting_approval";
    if (active && now - pivot > STALE_RUNNING_MS) {
      return {
        ...t,
        status: "interrupted" as const,
        failureReason: "Vance was interrupted. The window closed or the app lost connection.",
        recoverable: true,
        completedAt: now,
        logs: [
          ...t.logs.slice(-MAX_LOGS_PER_TASK + 1),
          { id: genId(), ts: now, level: "warning" as const, message: "Task interrupted — marking for recovery on next attempt." },
        ],
      };
    }
    return t;
  });
}

/* ── Hook ──────────────────────────────────────────────────────────────── */

export function useTaskEngine() {
  const [tasks, setTasks] = useState<LocalTask[]>(() => recoverStaleTasks(loadTasks()));
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Persist on change — debounced 250ms to batch rapid updates (log appends).
  useEffect(() => {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => saveTasks(tasks), 250);
    return () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    };
  }, [tasks]);

  // Sync across tabs (rare for Electron but good practice)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      try {
        const parsed = e.newValue ? (JSON.parse(e.newValue) as LocalTask[]) : [];
        setTasks(Array.isArray(parsed) ? parsed : []);
      } catch { /* ignore */ }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /* ── Mutators ────────────────────────────────────────────────────────── */

  const mutate = useCallback((id: string, updater: (t: LocalTask) => LocalTask) => {
    setTasks((prev) => prev.map((t) => t.id === id ? updater(t) : t));
  }, []);

  const enqueueTask = useCallback(
    (
      prompt: string,
      opts?: {
        parentChatId?: string | null;
        presetId?: string | null;
        riskLevel?: RiskLevel;
        autoStart?: boolean;       // default true — mark as running immediately
      }
    ): LocalTask => {
      const now = Date.now();
      const risk = opts?.riskLevel ?? classifyPrompt(prompt);
      const autoStart = opts?.autoStart ?? true;
      const task: LocalTask = {
        id: genId(),
        title: deriveTitle(prompt),
        prompt,
        status: autoStart ? "running" : "queued",
        riskLevel: risk,
        progress: autoStart ? 2 : 0,
        logs: [{ id: genId(), ts: now, level: "info" as const, message: autoStart ? "Task started." : "Queued." }],
        retryCount: 0,
        maxRetries: 3,
        createdAt: now,
        startedAt: autoStart ? now : undefined,
        parentChatId: opts?.parentChatId ?? null,
        presetId: opts?.presetId ?? null,
      };
      setTasks((prev) => [task, ...prev]);
      return task;
    },
    [],
  );

  const startTask = useCallback((id: string) => {
    mutate(id, (t) => ({ ...t, status: "running", startedAt: t.startedAt ?? Date.now(), progress: Math.max(t.progress, 2) }));
  }, [mutate]);

  const updateProgress = useCallback(
    (id: string, progress: number, currentStep?: string, toolName?: string) => {
      mutate(id, (t) => ({
        ...t,
        progress: Math.max(t.progress, Math.min(100, progress)),
        currentStep: currentStep ?? t.currentStep,
        toolName: toolName ?? t.toolName,
      }));
    },
    [mutate],
  );

  const appendLog = useCallback(
    (id: string, level: TaskLogLevel, message: string, tool?: string) => {
      mutate(id, (t) => ({
        ...t,
        logs: [...t.logs, { id: genId(), ts: Date.now(), level, message, tool }].slice(-MAX_LOGS_PER_TASK),
      }));
    },
    [mutate],
  );

  const markWaitingApproval = useCallback((id: string, toolName?: string) => {
    mutate(id, (t) => ({
      ...t,
      status: "waiting_approval",
      toolName: toolName ?? t.toolName,
      logs: [...t.logs, { id: genId(), ts: Date.now(), level: "info" as const, message: "Waiting for your approval.", tool: toolName }].slice(-MAX_LOGS_PER_TASK),
    }));
  }, [mutate]);

  const completeTask = useCallback((id: string, resultSummary?: string) => {
    const now = Date.now();
    mutate(id, (t) => ({
      ...t,
      status: "succeeded",
      progress: 100,
      completedAt: now,
      resultSummary: resultSummary ?? t.resultSummary,
      logs: [...t.logs, { id: genId(), ts: now, level: "info" as const, message: "Task succeeded." }].slice(-MAX_LOGS_PER_TASK),
    }));
  }, [mutate]);

  const failTask = useCallback((id: string, reason: string, recoverable = true) => {
    const now = Date.now();
    mutate(id, (t) => ({
      ...t,
      status: "failed",
      completedAt: now,
      failureReason: reason,
      recoverable,
      logs: [...t.logs, { id: genId(), ts: now, level: "error" as const, message: `Failed: ${reason}` }].slice(-MAX_LOGS_PER_TASK),
    }));
  }, [mutate]);

  const cancelTask = useCallback((id: string) => {
    const now = Date.now();
    mutate(id, (t) => ({
      ...t,
      status: "cancelled",
      completedAt: now,
      logs: [...t.logs, { id: genId(), ts: now, level: "info" as const, message: "Cancelled by user." }].slice(-MAX_LOGS_PER_TASK),
    }));
  }, [mutate]);

  const pauseTask = useCallback((id: string) => {
    mutate(id, (t) => t.status === "running" ? {
      ...t,
      status: "paused",
      logs: [...t.logs, { id: genId(), ts: Date.now(), level: "info" as const, message: "Paused by user." }].slice(-MAX_LOGS_PER_TASK),
    } : t);
  }, [mutate]);

  const resumeTask = useCallback((id: string) => {
    mutate(id, (t) => t.status === "paused" ? {
      ...t,
      status: "running",
      logs: [...t.logs, { id: genId(), ts: Date.now(), level: "info" as const, message: "Resumed." }].slice(-MAX_LOGS_PER_TASK),
    } : t);
  }, [mutate]);

  const retryTask = useCallback((id: string) => {
    const now = Date.now();
    mutate(id, (t) => ({
      ...t,
      status: "queued",
      progress: 0,
      retryCount: t.retryCount + 1,
      failureReason: undefined,
      recoverable: undefined,
      completedAt: undefined,
      startedAt: now,
      logs: [...t.logs, { id: genId(), ts: now, level: "retry" as const, message: `Retry #${t.retryCount + 1} started.` }].slice(-MAX_LOGS_PER_TASK),
    }));
  }, [mutate]);

  const removeTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearCompleted = useCallback(() => {
    setTasks((prev) => prev.filter((t) =>
      t.status !== "succeeded" && t.status !== "cancelled"
    ));
  }, []);

  /* ── Derived views ──────────────────────────────────────────────────── */

  const runningTasks     = useMemo(() => tasks.filter((t) => t.status === "running" || t.status === "paused"), [tasks]);
  const queuedTasks      = useMemo(() => tasks.filter((t) => t.status === "queued"), [tasks]);
  const awaitingApproval = useMemo(() => tasks.filter((t) => t.status === "waiting_approval"), [tasks]);
  const failedTasks      = useMemo(() => tasks.filter((t) => t.status === "failed" || t.status === "interrupted"), [tasks]);
  const completedTasks   = useMemo(() => tasks.filter((t) => t.status === "succeeded"), [tasks]);

  const latestTask = tasks[0];

  /* ── Usage stats (today) ────────────────────────────────────────────── */

  const stats = useMemo(() => {
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const todayStart = startOfDay.getTime();
    const today = tasks.filter((t) => t.createdAt >= todayStart);
    const doneToday = today.filter((t) => t.status === "succeeded");
    const failedToday = today.filter((t) => t.status === "failed" || t.status === "interrupted");

    const durationsMs = doneToday
      .filter((t) => t.startedAt && t.completedAt)
      .map((t) => (t.completedAt! - t.startedAt!));
    const avgDurationMs = durationsMs.length > 0
      ? durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length
      : 0;

    return {
      totalToday: today.length,
      succeededToday: doneToday.length,
      failedToday: failedToday.length,
      successRate: today.length > 0
        ? Math.round((doneToday.length / Math.max(1, today.length)) * 100)
        : 0,
      avgDurationMs,
    };
  }, [tasks]);

  return {
    tasks,
    latestTask,
    runningTasks,
    queuedTasks,
    awaitingApproval,
    failedTasks,
    completedTasks,
    stats,

    enqueueTask,
    startTask,
    updateProgress,
    appendLog,
    markWaitingApproval,
    completeTask,
    failTask,
    cancelTask,
    pauseTask,
    resumeTask,
    retryTask,
    removeTask,
    clearCompleted,
  };
}

export type TaskEngine = ReturnType<typeof useTaskEngine>;

/** Format elapsed ms into a compact human string ("3s", "2m 14s", "1h 4m"). */
export function formatElapsed(ms: number): string {
  if (ms < 1000) return "now";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return rs > 0 ? `${m}m ${rs}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
}
