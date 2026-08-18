/**
 * useTaskReceipt — fetches the REAL backend receipt for a task on demand.
 *
 * Endpoint: GET /api/v3/tasks/{taskId}/receipt (vance-core). Lazy: only fetches
 * when `enabled` is true (e.g. when a row is expanded). Honest: returns null and
 * surfaces an error on 404/failure — never fabricates a receipt.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export interface EmailDraft {
  kind: "email_draft" | "calendar_proposal";
  to?: string; subject?: string; body?: string;        // email
  title?: string; when?: string; attendees?: string[];  // calendar
  sent?: boolean; send_enabled?: boolean; send_blocked_reason?: string;
  requires_approval?: boolean;
}

// Privacy-aware routing reflection on the receipt. TAGS only — never raw content.
// `classification_reason` holds safe tags (e.g. "touches_email"), never user text.
export interface ReceiptPrivacy {
  privacy_level?: "normal" | "private" | "highly_sensitive" | null;
  classification_reason?: string[];
  provider_selected?: "ollama" | "openclaw" | "none" | null;
  local_required?: boolean;
  cloud_fallback_approved?: boolean;
  blocked?: boolean;
  secrets_detected?: boolean;
}

// Blackbox step journal row (additive; older receipts omit `steps`). `kind`
// is nightshift | governor | retry | usage today; unknown kinds render
// generically so the UI never breaks on a new kind.
export interface ReceiptStep {
  task_id?: string;
  idx?: number;
  kind: string;
  summary?: string;
  status?: string;
  artifact_path?: string | null;
  tokens_in?: number;
  tokens_out?: number;
  cost_usd?: number;
  ts?: number;
}

// Provider-reported (billing-grade) usage, distinct from the estimated
// tokens_and_cost block. `present` false on older receipts / runs with no
// real usage recorded.
export interface ReceiptUsageReal {
  present?: boolean;
  tokens_in?: number;
  tokens_out?: number;
  cost_usd?: number;
}

export interface TaskReceipt {
  task_id: string;
  final_status?: string;
  status_reason?: string;
  result_summary?: string;
  evidence?: { verdict?: string; supports_success_claim?: boolean; signals?: string[] };
  actions?: { attempted?: unknown[]; completed?: unknown[]; tools_used?: string[] };
  // Curated execution + draft surfaces (no secrets). `draft` is the structured
  // email_draft / calendar_proposal; `sent` is always false (OAuth-gated off).
  execution?: { executed?: boolean; browser_status?: string; sent?: boolean; send_blocked_reason?: string };
  draft?: EmailDraft | null;
  privacy?: ReceiptPrivacy | null;
  steps?: ReceiptStep[];
  usage_real?: ReceiptUsageReal;
  tokens_and_cost?: {
    calls?: number; total_tokens_estimated?: number;
    estimated_cost_usd?: number; estimated?: boolean;
  };
  [k: string]: unknown;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

export interface UseTaskReceiptReturn {
  receipt: TaskReceipt | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useTaskReceipt(taskId: string | null, enabled: boolean): UseTaskReceiptReturn {
  const [receipt, setReceipt] = useState<TaskReceipt | null>(null);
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
      const body = (await res.json()) as { receipt?: TaskReceipt };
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
    if (enabled) void refresh();
    return () => { alive.current = false; };
  }, [enabled, refresh]);

  return { receipt, loading, error, refresh };
}
