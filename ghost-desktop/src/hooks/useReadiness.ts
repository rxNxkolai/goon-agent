/**
 * useReadiness — fetches the product readiness checklist (GET /api/v3/readiness).
 *
 * Public endpoint (read-only, secret-free). Returns the grouped capability list
 * (core / intelligence / product), each ready/warn/blocked with an action hint.
 * Honest: null + error on failure; never fabricates a ready state.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export type ReadinessStatus = "ready" | "warn" | "blocked";

export interface ReadinessItem {
  key: string;
  label: string;
  category: "core" | "intelligence" | "product";
  status: ReadinessStatus;
  detail: string;
  hint: string;
}

export interface ReadinessPayload {
  overall: ReadinessStatus;
  demoable: boolean;
  summary: { ready: number; warn: number; blocked: number; total: number };
  core_blocked: string[];
  items: ReadinessItem[];
  categories: string[];
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon — readiness is public */ }
  return {};
}

export interface UseReadinessReturn {
  readiness: ReadinessPayload | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useReadiness(): UseReadinessReturn {
  const [readiness, setReadiness] = useState<ReadinessPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const headers = await authHeaders();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/readiness`,
        { signal: ctrl.signal, headers });
      clearTimeout(tid);
      if (!alive.current) return;
      if (!res.ok) { setError(friendlyError(res.status, "readiness")); setReadiness(null); return; }
      setReadiness((await res.json()) as ReadinessPayload);
    } catch (e) {
      clearTimeout(tid);
      if (alive.current) { setError(friendlyError(e, "readiness")); setReadiness(null); }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  return { readiness, loading, error, refresh };
}
