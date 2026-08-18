/**
 * useForge, the Tool Forge: tools Vance has authored, governed before they run.
 *
 * The registry and governance are real and persisted. RUNNING is GATED:
 * authored code never executes in-process. It runs only through a live OpenClaw
 * exec runtime; otherwise a run returns ran:false with an honest reason
 * (runtime_unavailable / not_registered / not_found). A tool moves draft ->
 * registered -> disabled under explicit governance here.
 *
 * Safety posture mirrors the scheduler: no payment, no real sends, no
 * messaging, no in-process exec. Risky actions defer to approval.
 *
 * Endpoints: GET /api/v3/forge, /forge/status, POST /forge,
 * GET /forge/{id}, PATCH /forge/{id}, POST /forge/{id}/register,
 * POST /forge/{id}/run, DELETE /forge/{id}.
 *
 * If the backend route is not wired yet, the hook stays honest: it surfaces a
 * "not configured" status instead of inventing tools.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export type ForgeStatus = "draft" | "registered" | "disabled";

export interface ForgeTool {
  id: string;
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  language: string;        // python | node
  code: string;
  status: ForgeStatus;
  created_by: string;
  created_at: number;
}

export interface ForgeRegistryStatus {
  ok: boolean;
  count: number;
  registered: number;
  runtime_available: boolean;
  run_gated: boolean;
  sandbox: string[];
  store?: string;
  load_error?: string | null;
  available: boolean;      // false when the backend route is not wired yet
  reason?: string;         // e.g. "not_configured"
}

export interface ForgeRunResult {
  ran: boolean;
  reason?: string;         // runtime_unavailable | not_registered | not_found | ok | runtime_error | runtime_dispatch
  status?: string;         // current tool status, when not_registered
  detail?: string;
  status_code?: number;
  error?: string | null;
}

export interface NewToolInput {
  name: string;
  description?: string;
  input_schema?: Record<string, unknown>;
  language?: string;
  code?: string;
}

export interface UseForgeReturn {
  tools: ForgeTool[];
  status: ForgeRegistryStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  create: (input: NewToolInput) => Promise<ForgeTool | null>;
  register: (id: string) => Promise<void>;
  run: (id: string, args?: Record<string, unknown>) => Promise<ForgeRunResult | null>;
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

export function useForge(): UseForgeReturn {
  const [tools, setTools] = useState<ForgeTool[]>([]);
  const [status, setStatus] = useState<ForgeRegistryStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [listRes, statusRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/forge`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/forge/status`, { headers }),
      ]);
      if (!alive.current) return;
      if (listRes.status === 404 || statusRes.status === 404) {
        // Route not wired yet, stay honest, do not fabricate tools.
        setTools([]);
        setStatus({
          ok: false, count: 0, registered: 0, runtime_available: false,
          run_gated: true, sandbox: [],
          available: false, reason: "not_configured",
        });
        return;
      }
      const list = (await listRes.json()) as { tools?: ForgeTool[] };
      const st = (await statusRes.json()) as Partial<ForgeRegistryStatus>;
      setTools(list.tools ?? []);
      setStatus({
        ok: st.ok ?? true,
        count: st.count ?? 0,
        registered: st.registered ?? 0,
        runtime_available: st.runtime_available ?? false,
        run_gated: st.run_gated ?? true,
        sandbox: st.sandbox ?? [],
        store: st.store,
        load_error: st.load_error,
        available: true,
        reason: st.reason,
      });
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "forge"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const create = useCallback(async (input: NewToolInput): Promise<ForgeTool | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/forge`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          name: input.name,
          description: input.description ?? "",
          input_schema: input.input_schema ?? {},
          language: input.language ?? "python",
          code: input.code ?? "",
        }),
      });
      const body = (await res.json()) as { tool?: ForgeTool };
      await refresh();
      return body.tool ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const register = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/forge/${id}/register`, {
      method: "POST", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  const run = useCallback(async (id: string, args?: Record<string, unknown>): Promise<ForgeRunResult | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/forge/${id}/run`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ args: args ?? {} }),
      });
      const body = (await res.json()) as { result?: ForgeRunResult };
      await refresh();
      return body.result ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/forge/${id}`, {
      method: "DELETE", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  return { tools, status, loading, error, refresh, create, register, run, remove };
}
