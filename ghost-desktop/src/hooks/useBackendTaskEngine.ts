/**
 * useBackendTaskEngine — Wave 5.1 backend-backed replacement for useTaskEngine.
 *
 * Returns the exact same surface as useTaskEngine so existing consumers
 * (ActivityView, App.tsx bridge, etc.) can switch with a one-line import
 * change. Under the hood, truth lives in SQLite via /api/v3/tasks.
 *
 * Compatibility notes:
 *   - `tasks` is a LocalTask[] derived from BackendTask[] via taskAdapter.
 *   - Write methods are async-fire-and-forget so the legacy sync call sites
 *     don't need to await. Errors are swallowed but logged to console.
 *   - `enqueueTask(promptOrSpec)` returns the new LocalTask *synchronously
 *     optimistically* — the real backend id replaces the optimistic id after
 *     the create resolves. Most consumers only use the returned id as a key.
 *   - Legacy "progress / log" write methods are no-ops that the UI no longer
 *     needs — backend owns the progress stream now.
 */
import { useCallback, useMemo } from "react";
import { classifyPrompt, type RiskLevel } from "../data/taskRisk";
import { useBackendTasks } from "./useBackendTasks";
import type { LocalTask, TaskLogLevel, TaskStatus } from "./useTaskEngine";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";
import { BackendConnectError } from "../services/backendTasks";

interface EnqueueOpts {
  parentChatId?: string | null;
  presetId?: string | null;
  riskLevel?: RiskLevel;
  autoStart?: boolean;
  title?: string;
  toolName?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export function useBackendTaskEngine() {
  const be = useBackendTasks({ limit: 120 });

  const tasks = be.localTasks;

  const runningTasks     = useMemo(() => tasks.filter((t) => t.status === "running" || t.status === "paused" || t.status === "cancelling"), [tasks]);
  const queuedTasks      = useMemo(() => tasks.filter((t) => t.status === "queued"), [tasks]);
  const awaitingApproval = useMemo(() => tasks.filter((t) => t.status === "waiting_approval"), [tasks]);
  const failedTasks      = useMemo(() => tasks.filter((t) => t.status === "failed" || t.status === "interrupted"), [tasks]);
  const completedTasks   = useMemo(() => tasks.filter((t) => t.status === "succeeded"), [tasks]);
  const latestTask       = tasks[0];

  const stats = useMemo(() => {
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const todayStart = startOfDay.getTime();
    const today = tasks.filter((t) => t.createdAt >= todayStart);
    const doneToday = today.filter((t) => t.status === "succeeded");
    const failedToday = today.filter((t) => t.status === "failed" || t.status === "interrupted");
    const durationsMs = doneToday
      .filter((t) => t.startedAt && t.completedAt)
      .map((t) => (t.completedAt as number) - (t.startedAt as number));
    const avgDurationMs = durationsMs.length > 0
      ? durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length
      : 0;

    return {
      totalToday: today.length,
      succeededToday: doneToday.length,
      failedToday: failedToday.length,
      avgDurationMs,
      successRate: today.length > 0 ? doneToday.length / today.length : 0,
    };
  }, [tasks]);

  // ── Write surface (backend-backed) ──────────────────────────

  const enqueueTask = useCallback((prompt: string, opts?: EnqueueOpts): LocalTask => {
    const classified = classifyPrompt(prompt);
    const riskLevel = opts?.riskLevel ?? classified;

    // Optimistic local-id while the POST is in flight — real id replaces it
    // when the tasks list refreshes.
    const optimisticId = `opt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    // Fire POST — real backend task replaces optimistic within ~1 poll.
    void be.enqueue({
      prompt,
      title: opts?.title,
      risk_tier: riskLevel,
      metadata: {
        ...(opts?.metadata || {}),
        parentChatId: opts?.parentChatId ?? null,
        requestId: opts?.requestId ?? null,
        toolName: opts?.toolName ?? null,
        presetId: opts?.presetId ?? null,
      },
    }).catch((err) => {
      // eslint-disable-next-line no-console
      console.warn("[useBackendTaskEngine] enqueue failed:", err);
    });

    const now = Date.now();
    return {
      id: optimisticId,
      title: opts?.title || prompt.split("\n")[0].slice(0, 120),
      prompt,
      status: "queued" as TaskStatus,
      riskLevel,
      progress: 0,
      currentStep: undefined,
      logs: [],
      retryCount: 0,
      maxRetries: 3,
      createdAt: now,
      startedAt: undefined,
      completedAt: undefined,
      resultSummary: undefined,
      failureReason: undefined,
      recoverable: false,
      parentChatId: opts?.parentChatId ?? null,
      requestId: opts?.requestId ?? null,
      toolName: opts?.toolName ?? null,
      presetId: opts?.presetId ?? null,
    };
  }, [be]);

  // Legacy progress/log writes — UI still calls these from App.tsx bridge.
  // Backend is the source of truth now; these become no-ops.
  const startTask      = useCallback((_id: string) => { /* backend owns lifecycle */ }, []);
  const updateProgress = useCallback((_id: string, _p: number, _step?: string) => { /* no-op */ }, []);
  const appendLog      = useCallback((_id: string, _level: TaskLogLevel, _message: string, _tool?: string) => { /* no-op */ }, []);
  const markWaitingApproval = useCallback((_id: string, _reason?: string) => { /* no-op */ }, []);
  const completeTask   = useCallback((_id: string, _summary?: string) => { /* no-op */ }, []);
  const failTask       = useCallback((_id: string, _reason: string, _recoverable?: boolean) => { /* no-op */ }, []);
  const pauseTask = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;
    if (backendStatus.getStatus() === "offline") return;
    void (async () => {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 7_000);
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(id)}/pause`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (!res.ok) {
          backendStatus.recordFailure("5xx");
          throw new BackendConnectError();
        }
        backendStatus.recordSuccess();
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === "AbortError";
        backendStatus.recordFailure(isAbort ? "timeout" : "connect");
        console.warn("[backend] pause failed:", err);
      }
    })();
  }, []);

  const resumeTask = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;
    if (backendStatus.getStatus() === "offline") return;
    void (async () => {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 7_000);
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(id)}/resume`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (!res.ok) {
          backendStatus.recordFailure("5xx");
          throw new BackendConnectError();
        }
        backendStatus.recordSuccess();
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === "AbortError";
        backendStatus.recordFailure(isAbort ? "timeout" : "connect");
        console.warn("[backend] resume failed:", err);
      }
    })();
  }, []);

  const cancelTask = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;  // optimistic — not yet live
    void be.cancel(id).catch((err) => console.warn("[backend] cancel failed:", err));
  }, [be]);

  /** Direct remote cancel (used by TaskRail). Same semantics as cancelTask. */
  const cancelTaskRemote = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;
    if (backendStatus.getStatus() === "offline") return;
    void (async () => {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 7_000);
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(id)}/cancel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (!res.ok) backendStatus.recordFailure("5xx");
        else backendStatus.recordSuccess();
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === "AbortError";
        backendStatus.recordFailure(isAbort ? "timeout" : "connect");
        console.warn("[backend] cancelRemote failed:", err);
      }
    })();
  }, []);

  const retryTask = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;
    void be.retry(id).catch((err) => console.warn("[backend] retry failed:", err));
  }, [be]);

  const removeTask = useCallback((id: string) => {
    if (id.startsWith("opt_")) return;
    void be.remove(id).catch((err) => console.warn("[backend] remove failed:", err));
  }, [be]);

  const clearCompleted = useCallback(() => {
    // Best-effort — backend delete each completed task in parallel.
    completedTasks.forEach((t) => void be.remove(t.id).catch(() => { /* ignore */ }));
  }, [be, completedTasks]);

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
    cancelTaskRemote,
    pauseTask,
    resumeTask,
    retryTask,
    removeTask,
    clearCompleted,
  };
}

export type BackendTaskEngine = ReturnType<typeof useBackendTaskEngine>;
