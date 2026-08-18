/**
 * useContextScan, the personal-context indexing flow (T2).
 *
 * A scan lets Vance read and index parts of your machine so it can work with
 * your real context. It is gated by design:
 *   - "manual" and "folders" scopes only touch what you list.
 *   - "full" scope needs an explicit consent step: the POST carries
 *     {confirm:true} and nothing scans until you give it.
 *   - A deny-list (read from the backend) names paths that are never scanned,
 *     no matter the scope. The UI shows it so the boundary is visible.
 *
 * Endpoints:
 *   POST /api/v3/context/scan      {scope, folders?, confirm?}
 *   GET  /api/v3/context/status    -> {scanned, indexed, skipped, ...}
 *   GET  /api/v3/context/deny-list -> the never-scan paths
 *
 * If a route is not wired on this build, the hook stays honest and reports a
 * "not configured" status instead of inventing numbers.
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/** Scope of a scan. "full" requires consent ({confirm:true}). */
export type ScanScope = "full" | "folders" | "manual";

/** Summary of what the index currently holds. */
export interface ContextStatus {
  scanned: number;
  indexed: number;
  skipped: number;
  /** Plain last-run state, e.g. "idle" | "ran" | "needs_consent" | "needs_model". */
  state?: string;
  /** Human last-run line, when the backend sends one. */
  last_run?: string | null;
  /** false when the backend route is not wired yet. */
  available: boolean;
}

/** Result of POST /context/scan. */
export interface ScanResult {
  ok: boolean;
  status?: string;     // scanned | needs_consent | not_configured | needs_model | dry_run
  scanned?: number;
  indexed?: number;
  skipped?: number;
  detail?: string;
}

export interface UseContextScanReturn {
  status: ContextStatus | null;
  denyList: string[];
  loading: boolean;
  scanning: boolean;
  error: string | null;
  /** false when the backend route is not wired on this build. */
  available: boolean;
  refresh: () => Promise<void>;
  /**
   * Run a scan. For "full" scope you MUST pass confirm:true after the user
   * gives consent; the backend rejects a full scan without it.
   */
  scan: (input: { scope: ScanScope; folders?: string[]; confirm?: boolean }) => Promise<ScanResult>;
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* localhost single-user; principal still resolves */ }
  return h;
}

export function useContextScan(): UseContextScanReturn {
  const [status, setStatus] = useState<ContextStatus | null>(null);
  const [denyList, setDenyList] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [statusRes, denyRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/context/status`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/context/deny-list`, { headers }),
      ]);
      if (!alive.current) return;

      if (statusRes.status === 404) {
        // Route not wired yet. Stay honest.
        setStatus({ scanned: 0, indexed: 0, skipped: 0, state: "not_configured", available: false });
        setAvailable(false);
      } else if (statusRes.ok) {
        setAvailable(true);
        const st = (await statusRes.json()) as Partial<ContextStatus> & Record<string, unknown>;
        setStatus({
          scanned: Number(st.scanned ?? 0),
          indexed: Number(st.indexed ?? 0),
          skipped: Number(st.skipped ?? 0),
          state: (st.state as string | undefined) ?? undefined,
          last_run: (st.last_run as string | null | undefined) ?? null,
          available: true,
        });
      } else {
        setError(friendlyError(statusRes.status, "context"));
      }

      // The deny-list is best-effort: a missing route should not blank the page.
      if (denyRes.ok) {
        const dl = (await denyRes.json()) as { deny_list?: unknown[]; paths?: unknown[] } & Record<string, unknown>;
        const list = (Array.isArray(dl.deny_list) ? dl.deny_list
          : Array.isArray(dl.paths) ? dl.paths
          : []) as unknown[];
        setDenyList(list.map((p) => String(p)).filter(Boolean));
      } else {
        setDenyList([]);
      }
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "context"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const scan = useCallback(async (
    input: { scope: ScanScope; folders?: string[]; confirm?: boolean },
  ): Promise<ScanResult> => {
    setScanning(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { scope: input.scope };
      if (input.folders && input.folders.length) body.folders = input.folders;
      // Full scope is the only one that carries explicit consent.
      if (input.scope === "full") body.confirm = Boolean(input.confirm);
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/context/scan`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify(body),
      });
      if (res.status === 404) {
        if (alive.current) setAvailable(false);
        return { ok: false, status: "not_configured", detail: "Scanning is not available on this build." };
      }
      const data = (await res.json().catch(() => ({}))) as
        { ok?: boolean; status?: string; scanned?: number; indexed?: number; skipped?: number; detail?: string; error?: string };
      if (!res.ok || data.ok === false) {
        const detail = data.detail ?? data.error ?? friendlyError(res.status, "context");
        // A full scan rejected for missing consent is an honest, expected state.
        if (alive.current && data.status !== "needs_consent") setError(detail);
        return { ok: false, status: data.status, detail };
      }
      await refresh();
      return {
        ok: true,
        status: data.status,
        scanned: data.scanned,
        indexed: data.indexed,
        skipped: data.skipped,
      };
    } catch (e) {
      const detail = friendlyError(e, "context");
      if (alive.current) setError(detail);
      return { ok: false, detail };
    } finally {
      if (alive.current) setScanning(false);
    }
  }, [refresh]);

  return { status, denyList, loading, scanning, error, available, refresh, scan };
}
