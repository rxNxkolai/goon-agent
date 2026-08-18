/**
 * useTaskTimeline — fetches the real lifecycle timeline for a task.
 * GET /api/v3/tasks/{taskId}/timeline. Real evidence only; null + error on 404.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export interface TimelinePhase {
  phase: string;
  label: string;
  status: "done" | "na" | "pending";
  ts: number | null;
  detail: string;
}

export interface TaskTimeline {
  task_id: string;
  final_status?: string;
  phases: TimelinePhase[];
  phase_count_done?: number;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

export function useTaskTimeline(taskId: string | null, enabled: boolean) {
  const [timeline, setTimeline] = useState<TaskTimeline | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(taskId)}/timeline`,
        { signal: ctrl.signal, headers });
      clearTimeout(tid);
      if (!alive.current) return;
      if (!res.ok) { setTimeline(null); setError(res.status === 404 ? "no timeline" : `http-${res.status}`); return; }
      setTimeline((await res.json()) as TaskTimeline);
    } catch (e) {
      clearTimeout(tid);
      if (alive.current) setError(e instanceof Error ? e.message : "fetch-failed");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    alive.current = true;
    if (enabled) void refresh();
    return () => { alive.current = false; };
  }, [enabled, refresh]);

  return { timeline, loading, error, refresh };
}
