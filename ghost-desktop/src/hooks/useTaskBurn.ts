/**
 * useTaskBurn — live cost of one running task for the Home burn meter
 * (brief Phase 5). Polls the real receipt every 5s while enabled; the
 * receipt is rebuilt live server-side for in-memory tasks, so the number
 * moves as the run spends. Provider-reported usage wins over the
 * estimate, and when the receipt carries no cost block at all the hook
 * returns null — the chip renders nothing rather than an invented $0.
 */
import { useEffect, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

const POLL_MS = 5_000;

export interface TaskBurn {
  costUsd: number;
  /** true when provider-reported (billing-grade), false for the estimate. */
  isReal: boolean;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

export function useTaskBurn(taskId: string | null, enabled: boolean): TaskBurn | null {
  const [burn, setBurn] = useState<TaskBurn | null>(null);

  useEffect(() => {
    if (!taskId || !enabled) {
      setBurn(null);
      return;
    }
    let cancelled = false;

    const tick = async () => {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 5_000);
      try {
        const headers = await authHeaders();
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(taskId)}/receipt`,
          { headers, signal: ctrl.signal },
        );
        if (cancelled || !res.ok) return;
        const body = (await res.json()) as {
          receipt?: {
            usage_real?: { present?: boolean; cost_usd?: number };
            tokens_and_cost?: { estimated_cost_usd?: number };
          };
        };
        const r = body.receipt;
        if (r?.usage_real?.present && typeof r.usage_real.cost_usd === "number") {
          setBurn({ costUsd: r.usage_real.cost_usd, isReal: true });
        } else if (typeof r?.tokens_and_cost?.estimated_cost_usd === "number") {
          setBurn({ costUsd: r.tokens_and_cost.estimated_cost_usd, isReal: false });
        } else {
          setBurn(null);
        }
      } catch {
        // keep the last honest reading; the poll retries
      } finally {
        clearTimeout(tid);
      }
    };

    void tick();
    const id = setInterval(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [taskId, enabled]);

  return burn;
}
