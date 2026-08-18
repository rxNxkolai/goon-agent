/**
 * useTriggers, continuous-loop triggers (watchers + schedules + signals).
 *
 * A trigger is the "when" of an automation: a watched source, a schedule, or a
 * signal that wakes Vance to plan work. Triggers are sandboxed exactly like the
 * scheduler: a fired trigger can never pay, send, or act unattended. Payments
 * are blocked, real-world actions defer to approval, and only low-risk text
 * runs locally. "Run once (sandbox)" is always safe: it plans a dry-run and
 * never dispatches a real action.
 *
 * Endpoints: GET /api/v3/triggers, /triggers/status, POST /triggers,
 * /triggers/{id}/{pause,resume,fire}, DELETE /triggers/{id}.
 *
 * If the backend route is not yet wired, the hook stays honest: it surfaces a
 * "not configured" status instead of inventing triggers.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export type TriggerState = "active" | "paused" | "dry_run" | "sandbox" | "needs_model" | "not_configured";

export interface Trigger {
  id: string;
  name: string;
  kind: string;            // schedule | watch | signal | source
  watches: string;         // human description of what it watches
  state: TriggerState;
  paused: boolean;
  boundary: string;        // plain-language safety boundary
  last_fired_status: string;
  fire_count: number;
  needs: string[];         // missing connectors / model, plainly listed
}

export interface TriggersStatus {
  count: number;
  active: number;
  paused: number;
  live_enabled: boolean;
  dry_run_only: boolean;
  sandbox: string[];
  available: boolean;      // false when the backend route is not wired yet
  reason?: string;         // e.g. "not_configured" | "needs_model"
}

export interface FireResult {
  status?: string;         // dry_run | sandbox | not_configured | needs_model | planned
  executed?: boolean;
  reason?: string;
  detail?: string;
  plan?: string[];
}

export interface UseTriggersReturn {
  triggers: Trigger[];
  status: TriggersStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  pause: (id: string, paused: boolean) => Promise<void>;
  fire: (id: string) => Promise<FireResult | null>;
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

export function useTriggers(): UseTriggersReturn {
  const [triggers, setTriggers] = useState<Trigger[]>([]);
  const [status, setStatus] = useState<TriggersStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [listRes, statusRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/triggers`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/triggers/status`, { headers }),
      ]);
      if (!alive.current) return;
      if (listRes.status === 404 || statusRes.status === 404) {
        // Route not wired yet, stay honest, do not fabricate triggers.
        setTriggers([]);
        setStatus({
          count: 0, active: 0, paused: 0, live_enabled: false,
          dry_run_only: true, sandbox: [], available: false, reason: "not_configured",
        });
        return;
      }
      const list = (await listRes.json()) as { triggers?: Trigger[] };
      const st = (await statusRes.json()) as Partial<TriggersStatus>;
      setTriggers(list.triggers ?? []);
      setStatus({
        count: st.count ?? 0,
        active: st.active ?? 0,
        paused: st.paused ?? 0,
        live_enabled: st.live_enabled ?? false,
        dry_run_only: st.dry_run_only ?? true,
        sandbox: st.sandbox ?? [],
        available: st.available ?? true,
        reason: st.reason,
      });
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "triggers"));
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
    await fetch(`${BACKEND_BASE_URL}/api/v3/triggers/${id}/${paused ? "pause" : "resume"}`, {
      method: "POST", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  const fire = useCallback(async (id: string): Promise<FireResult | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/triggers/${id}/fire`, {
        method: "POST", headers: await authHeaders(),
      });
      const body = (await res.json()) as { receipt?: FireResult } & FireResult;
      await refresh();
      return body.receipt ?? body ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/triggers/${id}`, {
      method: "DELETE", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  return { triggers, status, loading, error, refresh, pause, fire, remove };
}
