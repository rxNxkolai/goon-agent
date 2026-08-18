import { BACKEND_BASE_URL } from "./backendConfig";

const CORE_URL = BACKEND_BASE_URL;

export interface DiagnosticsPayload {
  version: string;
  platform: string;
  userAgent: string;
  ts: string;
  backend: "reachable" | "unreachable";
  taskCount: number;
  lastErrors: unknown[];
}

export async function getDiagnostics(version: string): Promise<DiagnosticsPayload> {
  let backend: "reachable" | "unreachable" = "unreachable";
  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${CORE_URL}/api/v3/health`, { signal: ctrl.signal });
    clearTimeout(tid);
    if (res.ok) backend = "reachable";
  } catch {
    backend = "unreachable";
  }

  const lastErrors: unknown[] = [];

  // Count tasks from the live cache (ghost_tasks_cache_v2 written by useTasksV2)
  let taskCount = 0;
  try {
    const taskRaw = localStorage.getItem("ghost_tasks_cache_v2");
    if (taskRaw) {
      const tasks = JSON.parse(taskRaw);
      taskCount = Array.isArray(tasks) ? tasks.length : 0;
    }
  } catch {
    taskCount = 0;
  }

  return {
    version,
    platform: navigator.platform,
    userAgent: navigator.userAgent,
    ts: new Date().toISOString(),
    backend,
    taskCount,
    lastErrors,
  };
}
