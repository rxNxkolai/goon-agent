/**
 * useScheduler — scheduled jobs (dry-run by default; live executor flag-gated).
 *
 * The backend scheduler is sandboxed: a job can never pay, send, or act
 * unattended — payments are blocked, real-world actions defer to approval, and
 * only low-risk text runs locally. This hook lists jobs and exposes pause /
 * resume / run-now (sandboxed manual fire) / delete. run-now is always safe.
 *
 * Endpoints: GET /api/v3/schedule, /schedule/status, POST /schedule,
 * /schedule/{id}/{pause,resume,run_now}, DELETE /schedule/{id}.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export interface ScheduleRow {
  id: string;
  name: string;
  prompt: string;
  every: string;
  state: string;          // active | paused | done
  due_in_s: number;
  paused: boolean;
  last_run_status: string;
  run_count: number;
}

export interface SchedulerStatus {
  count: number;
  active: number;
  paused: number;
  live_enabled: boolean;
  executor_running: boolean;
  dry_run_only: boolean;
  sandbox: string[];
}

export interface UseSchedulerReturn {
  schedules: ScheduleRow[];
  status: SchedulerStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  pause: (id: string, paused: boolean) => Promise<void>;
  runNow: (id: string) => Promise<{ status?: string; executed?: boolean; detail?: string } | null>;
  remove: (id: string) => Promise<void>;
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* anon */ }
  return h;
}

export function useScheduler(): UseSchedulerReturn {
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [status, setStatus] = useState<SchedulerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [listRes, statusRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/schedule`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/schedule/status`, { headers }),
      ]);
      const list = (await listRes.json()) as { schedules?: ScheduleRow[] };
      const st = (await statusRes.json()) as SchedulerStatus;
      if (!alive.current) return;
      setSchedules(list.schedules ?? []);
      setStatus(st);
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "schedule"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const pause = useCallback(async (id: string, paused: boolean) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/schedule/${id}/${paused ? "pause" : "resume"}`, {
      method: "POST", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  const runNow = useCallback(async (id: string) => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/schedule/${id}/run_now`, {
        method: "POST", headers: await authHeaders(),
      });
      const body = (await res.json()) as { receipt?: { status?: string; executed?: boolean; detail?: string } };
      await refresh();
      return body.receipt ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/schedule/${id}`, {
      method: "DELETE", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  return { schedules, status, loading, error, refresh, pause, runNow, remove };
}
