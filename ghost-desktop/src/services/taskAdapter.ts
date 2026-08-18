/**
 * taskAdapter — bridge between durable BackendTask (/api/v3) and the legacy
 * LocalTask shape consumed by TaskProgressCard / ActivityView.
 *
 * Wave 5.1 migration strategy: every consumer keeps rendering a LocalTask,
 * but the source of truth becomes the backend. This eliminates split-state
 * without requiring every component to be rewritten.
 *
 * The adapter is intentionally lossless in the directions that matter:
 *   - progress is derived from current_step/total_steps OR step_title
 *   - logs are mapped 1:1 with sane defaults
 *   - status enum passes through (both sides now share the same values)
 *
 * LocalTask.requestId / parentChatId / toolName / presetId are tucked into
 * metadata_json on the backend; we round-trip them back here so the chat
 * bridge can still correlate.
 */
import type {
  BackendTask,
  BackendTaskLog,
  BackendTaskStatus,
} from "./backendTasks";
import type {
  LocalTask,
  TaskLog,
  TaskLogLevel,
  TaskStatus,
} from "../hooks/useTaskEngine";
import type { RiskLevel } from "../data/taskRisk";

/**
 * Error-class mapper (G11 fix 2026-04-26).
 *
 * Translates raw backend `error_message` / `status_reason` into a typed
 * class + tester-friendly copy + suggested action. Tasks UI should NEVER
 * render the raw exception string — show `friendly` and stash `raw` behind
 * a "Show details" disclosure.
 */
export type TaskErrorClass =
  | "system"
  | "network"
  | "planner"
  | "executor"
  | "tool"
  | "provider"
  | "cancelled"
  | "auto-archived"
  | "unknown";

export interface TaskErrorClassified {
  class: TaskErrorClass;
  friendly: string;
  suggestedAction?: string;
  raw: string;
}

export function classifyTaskError(
  errorMessage: string | null | undefined,
  statusReason: string | null | undefined,
): TaskErrorClassified | null {
  const raw = (errorMessage || statusReason || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (lower.includes("auto-archived: pre-stability-fix")) {
    return {
      class: "auto-archived",
      friendly: "Cleaned up automatically — this failure was caused by an earlier bug that's now fixed.",
      suggestedAction: "Run the task again.",
      raw,
    };
  }
  if (
    lower.includes("'str' object has no attribute 'request_id'") ||
    lower.includes('str object has no attribute "request_id"')
  ) {
    return {
      class: "system",
      friendly: "Vance couldn't start this task because of an internal mismatch.",
      suggestedAction: "Restart Vance and try again.",
      raw,
    };
  }
  if (lower.includes("planner_no_steps") || lower.includes("couldn't break that into steps")) {
    return {
      class: "planner",
      friendly: "Vance couldn't break that request into steps.",
      suggestedAction: "Try rephrasing — for example, 'open Spotify' or 'check my emails'.",
      raw,
    };
  }
  if (lower.includes("provider") && (lower.includes("unavailable") || lower.includes("timeout") || lower.includes("rate"))) {
    return {
      class: "provider",
      friendly: "The AI provider was unavailable.",
      suggestedAction: "Try again, or switch model in Settings.",
      raw,
    };
  }
  if (lower.includes("network") || lower.includes("failed to fetch") || lower.includes("econnrefused")) {
    return {
      class: "network",
      friendly: "Vance lost the connection to the backend.",
      suggestedAction: "Check your network and retry.",
      raw,
    };
  }
  if (lower.includes("cancelled by user") || lower.includes("cancel requested")) {
    return {
      class: "cancelled",
      friendly: "You cancelled this task.",
      raw,
    };
  }
  if (lower.startsWith("tool ") || lower.includes("tool error") || lower.includes("tool failed")) {
    return {
      class: "tool",
      friendly: "A step failed while Vance was running this task.",
      suggestedAction: "Retry, or rephrase the request.",
      raw,
    };
  }
  return {
    class: "executor",
    friendly: "Vance ran into a problem completing this task.",
    suggestedAction: "Retry, or rephrase the request.",
    raw,
  };
}

const LOG_LEVEL_MAP: Record<string, TaskLogLevel> = {
  info: "info",
  step: "step",
  retry: "retry",
  recovery: "recovery",
  warn: "warning",
  warning: "warning",
  error: "error",
  debug: "info",
  tool: "step",
};

function mapLogLevel(level: string): TaskLogLevel {
  return LOG_LEVEL_MAP[level?.toLowerCase?.() ?? ""] ?? "info";
}

function mapStatus(s: BackendTaskStatus): TaskStatus {
  // LocalTask originally didn't define `cancelling`; TaskProgressCard STATUS_CONFIG
  // is extended in Wave 5.1 to understand it. We pass it through here.
  return s as TaskStatus;
}

function mapRisk(tier: string | undefined): RiskLevel {
  const t = (tier || "low").toLowerCase();
  if (t === "high") return "high";
  if (t === "medium") return "medium";
  return "low";
}

function deriveProgress(t: BackendTask): number {
  if (t.status === "succeeded") return 100;
  if (t.status === "failed" || t.status === "cancelled" || t.status === "interrupted") return 100;
  if (t.total_steps > 0) {
    return Math.min(99, Math.round((t.current_step / t.total_steps) * 100));
  }
  // Indeterminate — render a shimmer-only value
  return t.status === "running" ? 0 : 0;
}

function mapLogs(logs?: BackendTaskLog[]): TaskLog[] {
  if (!logs) return [];
  return logs.map((l, i) => {
    const data = (l.data && typeof l.data === "object") ? (l.data as Record<string, unknown>) : {};
    const tool = typeof data.tool === "string" ? (data.tool as string) : undefined;
    const kind =
      typeof data.kind === "string"
        ? (data.kind as TaskLog["kind"])
        : undefined;
    const phase = typeof data.phase === "string" ? (data.phase as string) : undefined;
    const duration_ms = typeof data.duration_ms === "number" ? (data.duration_ms as number) : 0;
    return {
      id: String(l.id ?? `l_${i}`),
      ts: Math.round((l.ts || 0) * 1000),
      level: mapLogLevel(l.level || "info"),
      message: l.message || "",
      tool,
      kind,
      phase,
      duration_ms,
      data,
    };
  });
}

export function backendToLocal(t: BackendTask): LocalTask {
  const metadata = t.metadata_json || {};
  return {
    id: t.id,
    title: t.title || t.user_prompt?.split("\n")[0]?.slice(0, 120) || "Task",
    prompt: t.user_prompt || t.title || "",
    status: mapStatus(t.status),
    riskLevel: mapRisk(t.risk_tier),
    progress: deriveProgress(t),
    currentStep: t.step_title || undefined,
    logs: mapLogs(t.logs),
    retryCount: t.retry_count ?? 0,
    maxRetries: t.max_retries ?? 3,
    createdAt: Math.round((t.created_at || 0) * 1000),
    startedAt: t.started_at != null ? Math.round(t.started_at * 1000) : undefined,
    completedAt: t.finished_at != null ? Math.round(t.finished_at * 1000) : undefined,
    resultSummary: t.result_summary || undefined,
    failureReason: t.error_message || t.status_reason || undefined,
    recoverable: t.status === "failed" || t.status === "interrupted",
    parentChatId:
      (typeof (metadata as Record<string, unknown>).parentChatId === "string"
        ? ((metadata as Record<string, unknown>).parentChatId as string)
        : null) ?? null,
    requestId:
      (typeof (metadata as Record<string, unknown>).requestId === "string"
        ? ((metadata as Record<string, unknown>).requestId as string)
        : null) ?? null,
    toolName:
      (typeof (metadata as Record<string, unknown>).toolName === "string"
        ? ((metadata as Record<string, unknown>).toolName as string)
        : null) ?? null,
    presetId:
      (typeof (metadata as Record<string, unknown>).presetId === "string"
        ? ((metadata as Record<string, unknown>).presetId as string)
        : null) ?? null,
  };
}

export function backendListToLocal(tasks: BackendTask[]): LocalTask[] {
  return tasks.map(backendToLocal);
}
