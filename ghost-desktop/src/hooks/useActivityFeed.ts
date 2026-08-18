import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../supabase";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const API_BASE = BACKEND_BASE_URL;
const POLL_OK_MS = 5_000;          // happy path
const POLL_BACKOFF_MAX_MS = 60_000; // cap
const BACKOFF_AFTER_FAILURES = 2;  // switch to backoff after 2 consecutive failures

export interface ActivityEntry {
  id: string;
  timestamp: string;
  type: string;
  tool_name?: string | null;
  message: string;
  request_id?: string | null;
}

async function getAuthHeader(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* no session */ }
  return {};
}

/**
 * Activity feed with graceful offline handling.
 *
 * On success → poll every 5s.
 * On ≥2 consecutive failures → backoff exponentially up to 60s.
 * Recovers immediately on the next successful response.
 *
 * This prevents ERR_CONNECTION_REFUSED spam when ghost-core is not running,
 * while still letting the UI reconnect when it comes back.
 */
export function useActivityFeed(limit = 50) {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const failuresRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetch_ = useCallback(async () => {
    // Circuit breaker: skip fetch when globally offline.
    if (backendStatus.getStatus() === "offline") {
      if (mountedRef.current) {
        setError("offline");
        setLoading(false);
        failuresRef.current += 1;
      }
      return false;
    }
    try {
      const headers = await getAuthHeader();
      // G34 (2026-05-03): skip the fetch entirely until the user is signed in.
      // The backend rejects unauthenticated /activity/recent with 401, which
      // is correct, but the resulting log spam looks like a backend error to
      // testers. Stay quiet until we actually have a token.
      if (!headers.Authorization) {
        if (mountedRef.current) {
          setEntries([]);
          setError(null);
          setLoading(false);
        }
        return false;
      }
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 7_000);
      const res = await fetch(`${API_BASE}/activity/recent?limit=${limit}`, { headers, signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error(`${res.status}`);
      const data = (await res.json()) as ActivityEntry[];
      if (mountedRef.current) {
        setEntries(Array.isArray(data) ? data : []);
        setError(null);
        failuresRef.current = 0;
        backendStatus.recordSuccess();
      }
      return true;
    } catch (e) {
      if (mountedRef.current) {
        setError(e instanceof Error ? e.message : "offline");
        failuresRef.current += 1;
        const isAbort = e instanceof DOMException && e.name === "AbortError";
        backendStatus.recordFailure(isAbort ? "timeout" : "connect");
      }
      return false;
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [limit]);

  useEffect(() => {
    mountedRef.current = true;

    const scheduleNext = () => {
      if (!mountedRef.current) return;
      const delay = failuresRef.current >= BACKOFF_AFTER_FAILURES
        ? Math.min(POLL_OK_MS * Math.pow(2, failuresRef.current - 1), POLL_BACKOFF_MAX_MS)
        : POLL_OK_MS;
      timerRef.current = setTimeout(async () => {
        await fetch_();
        scheduleNext();
      }, delay);
    };

    void fetch_().then(() => scheduleNext());

    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [fetch_]);

  return { entries, loading, error, refresh: fetch_ };
}
