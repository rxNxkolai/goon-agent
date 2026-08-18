/**
 * useHeroReceipt — fetches a receipt for the ReceiptHero view.
 *
 * Thin wrapper over the existing /api/v3/tasks/{taskId}/receipt endpoint.
 * Uses BACKEND_BASE_URL from backendConfig (no invented URLs). Lazy: only
 * fetches when `enabled` is true. Returns null + error on failure; never
 * fabricates a receipt.
 *
 * This hook is intentionally separate from useTaskReceipt so the ReceiptHero
 * can be mounted in a standalone full-page context without dragging in the
 * drawer's state. The contract is identical: real data or nothing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { supabase } from "../../supabase";
import type { HeroReceipt } from "./receiptTypes";

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

export interface UseHeroReceiptReturn {
  receipt: HeroReceipt | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useHeroReceipt(taskId: string | null, enabled: boolean): UseHeroReceiptReturn {
  const [receipt, setReceipt] = useState<HeroReceipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 8_000);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(taskId)}/receipt`,
        { signal: ctrl.signal, headers },
      );
      clearTimeout(tid);
      if (!alive.current) return;
      if (!res.ok) {
        setReceipt(null);
        setError(res.status === 404 ? "no receipt yet" : `http-${res.status}`);
        return;
      }
      const body = (await res.json()) as { receipt?: HeroReceipt };
      setReceipt(body.receipt ?? null);
    } catch (e) {
      clearTimeout(tid);
      if (alive.current) setError(e instanceof Error ? e.message : "fetch-failed");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    alive.current = true;
    if (enabled && taskId) void refresh();
    return () => { alive.current = false; };
  }, [enabled, taskId, refresh]);

  return { receipt, loading, error, refresh };
}
