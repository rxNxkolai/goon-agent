/**
 * useBridgeApprovals — polls GET /api/v3/openclaw/pending every 3s and
 * exposes resolve(id, approved, reason?) which POSTs to
 * /api/v3/openclaw/approve.
 *
 * This is the OpenClaw bridge counterpart to usePendingApprovals — it
 * shares the same circuit-breaker discipline (offline backoff, 404
 * backoff, graceful degrade) so the ApprovalTray can render both lists
 * side-by-side without duplicate plumbing.
 *
 * The bridge dispatcher parks the agent task waiting on each approval;
 * resolve() unblocks it server-side. On timeout (default 180s) the
 * dispatcher auto-denies — so this hook should call resolve() promptly.
 *
 * Wave 1: routes are auth-gated; we attach Authorization: Bearer <token>
 * from the active Supabase session (mirrors useActivityFeed pattern).
 * `error` is now surfaced for the ApprovalCenter to render a degraded
 * banner instead of a silent empty list.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";
import { supabase } from "../supabase";

export interface BridgeApprovalItem {
  approvalId: string;
  requestId: string;
  userId: string;
  toolName: string;
  risk: string;
  ageSeconds: number;
}

const POLL_MS = 3_000;
const OFFLINE_BACKOFF_MS = 30_000;
const NOT_FOUND_BACKOFF_MS = 10_000;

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
  | { ok: true; items: BridgeApprovalItem[] }
  | { ok: false; error: string; items: BridgeApprovalItem[] };

async function fetchPendingBridgeApprovals(): Promise<FetchOutcome> {
  if (backendStatus.getStatus() === "offline") {
    return { ok: false, error: "offline", items: [] };
  }
  const headers = await getAuthHeaders();
  if (!headers.Authorization) {
    // No session — backend would 401. Report a clear, recoverable state.
    return { ok: false, error: "signed-out", items: [] };
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetch(`${BACKEND_BASE_URL}/api/v3/openclaw/pending`, {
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
    const data = (await res.json()) as { pending?: BridgeApprovalItem[] };
    return { ok: true, items: data.pending ?? [] };
  } catch (err) {
    clearTimeout(tid);
    const msg = err instanceof Error ? err.message : "fetch-failed";
    return { ok: false, error: msg, items: [] };
  }
}

async function postResolve(
  approvalId: string,
  approved: boolean,
  reason: string
): Promise<void> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const headers = await getAuthHeaders();
    await fetch(`${BACKEND_BASE_URL}/api/v3/openclaw/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ approvalId, approved, reason }),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(tid);
  }
}

export interface UseBridgeApprovalsResult {
  approvals: BridgeApprovalItem[];
  error: string | null;
  resolve: (approvalId: string, approved: boolean, reason?: string) => Promise<void>;
  refresh: () => void;
}

export function useBridgeApprovals(): UseBridgeApprovalsResult {
  const [approvals, setApprovals] = useState<BridgeApprovalItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const poll = useCallback(async () => {
    const outcome = await fetchPendingBridgeApprovals();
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

  const resolve = useCallback(
    async (approvalId: string, approved: boolean, reason: string = "") => {
      await postResolve(approvalId, approved, reason);
      setApprovals((prev) => prev.filter((a) => a.approvalId !== approvalId));
    },
    []
  );

  const refresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  return { approvals, error, resolve, refresh };
}
