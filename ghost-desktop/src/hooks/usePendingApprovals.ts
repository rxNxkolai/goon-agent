/**
 * usePendingApprovals — polls GET /api/v3/autonomy/pending_approvals every 3s.
 *
 * Circuit-breaker aware:
 *   - 30s backoff when backend is offline
 *   - 10s backoff when endpoint returns 404 (not yet deployed)
 *   - graceful-degrades to empty list on any error
 *
 * Wave 1: routes are auth-gated; we attach Authorization: Bearer <token>
 * from the active Supabase session (mirrors useActivityFeed pattern).
 * `error` is now surfaced for the ApprovalCenter to render a degraded
 * banner instead of a silent empty list.
 *
 * Exposes approve(id, edits?), skip(id), and refresh().
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";
import { supabase } from "../supabase";

export type ApprovalKind = "archive_batch" | "draft" | "generic";

export interface ApprovalItem {
  id: string;
  task_id: string;
  kind: ApprovalKind;
  payload: unknown;
  created_at: number;
}

interface ApprovalDecisionBody {
  decision: "approve" | "skip";
  edits?: { body?: string };
}

const POLL_MS = 3_000;
const OFFLINE_BACKOFF_MS = 30_000;
const NOT_FOUND_BACKOFF_MS = 10_000;

// Track 404 state outside component to avoid repeated attempts
let endpoint404 = false;

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    }
  } catch {
    // supabase unavailable
  }
  return { "Content-Type": "application/json" };
}

type FetchOutcome =
  | { ok: true; items: ApprovalItem[] }
  | { ok: false; error: string; items: ApprovalItem[] };

async function fetchPending(): Promise<FetchOutcome> {
  if (backendStatus.getStatus() === "offline") {
    return { ok: false, error: "offline", items: [] };
  }
  const headers = await getAuthHeaders();
  if (!headers.Authorization) {
    return { ok: false, error: "signed-out", items: [] };
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetch(`${BACKEND_BASE_URL}/api/v3/autonomy/pending_approvals`, {
      signal: ctrl.signal,
      headers,
    });
    clearTimeout(tid);
    if (res.status === 404) {
      endpoint404 = true;
      return { ok: false, error: "endpoint-missing", items: [] };
    }
    if (res.status === 401) {
      return { ok: false, error: "unauthorized", items: [] };
    }
    if (!res.ok) {
      return { ok: false, error: `http-${res.status}`, items: [] };
    }
    endpoint404 = false;
    const data = (await res.json()) as { approvals?: ApprovalItem[] };
    return { ok: true, items: data.approvals ?? [] };
  } catch (err) {
    clearTimeout(tid);
    const msg = err instanceof Error ? err.message : "fetch-failed";
    return { ok: false, error: msg, items: [] };
  }
}

async function postDecision(
  id: string,
  body: ApprovalDecisionBody
): Promise<void> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const headers = await getAuthHeaders();
    await fetch(
      `${BACKEND_BASE_URL}/api/v3/autonomy/approve/${encodeURIComponent(id)}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: ctrl.signal,
      }
    );
  } finally {
    clearTimeout(tid);
  }
}

export interface BrowserProceedResult {
  ok: boolean;
  status: string;
  detail: string;
}

// Execute a gated browser action AFTER its approval has been granted. The
// backend re-checks every safety gate (payment hard-block / allow-list can never
// be bypassed) and receipts the result — this only triggers the approved action.
async function postBrowserProceed(id: string): Promise<BrowserProceedResult> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 180_000); // browser-use first run is heavy
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(
      `${BACKEND_BASE_URL}/api/v3/browser/proceed/${encodeURIComponent(id)}`,
      { method: "POST", headers, signal: ctrl.signal }
    );
    const body = (await res.json().catch(() => ({}))) as {
      result?: { executed?: boolean; status?: string; detail?: string };
      detail?: string;
    };
    if (!res.ok) {
      return { ok: false, status: `http-${res.status}`, detail: body.detail ?? "" };
    }
    const r = body.result ?? {};
    return { ok: Boolean(r.executed), status: r.status ?? "unknown", detail: r.detail ?? "" };
  } catch (err) {
    return { ok: false, status: "error", detail: err instanceof Error ? err.message : "fetch-failed" };
  } finally {
    clearTimeout(tid);
  }
}

export interface UsePendingApprovalsResult {
  approvals: ApprovalItem[];
  error: string | null;
  approve: (id: string, edits?: { body?: string }) => Promise<void>;
  skip: (id: string) => Promise<void>;
  proceedBrowser: (id: string) => Promise<BrowserProceedResult>;
  refresh: () => void;
}

export function usePendingApprovals(): UsePendingApprovalsResult {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshSignalRef = useRef(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const poll = useCallback(async () => {
    const outcome = await fetchPending();
    setApprovals(outcome.items);
    setError(outcome.ok ? null : outcome.error);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      await poll();
      if (cancelled) return;

      const isOffline = backendStatus.getStatus() === "offline";
      const delay = isOffline
        ? OFFLINE_BACKOFF_MS
        : endpoint404
        ? NOT_FOUND_BACKOFF_MS
        : POLL_MS;

      timerRef.current = setTimeout(tick, delay);
    };

    void tick();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [poll, refreshTick]);

  const approve = useCallback(
    async (id: string, edits?: { body?: string }) => {
      await postDecision(id, { decision: "approve", ...(edits ? { edits } : {}) });
      setApprovals((prev) => prev.filter((a) => a.id !== id));
    },
    []
  );

  const skip = useCallback(async (id: string) => {
    await postDecision(id, { decision: "skip" });
    setApprovals((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const proceedBrowser = useCallback((id: string) => postBrowserProceed(id), []);

  const refresh = useCallback(() => {
    // Bump tick so the useEffect re-runs the poll cycle immediately
    setRefreshTick((t) => t + 1);
    // Also eagerly re-fire the signal so the ref-based tick loop restarts
    refreshSignalRef.current += 1;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  return { approvals, error, approve, skip, proceedBrowser, refresh };
}
