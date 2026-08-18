/**
 * useSessions — Wave 5.2 poller for /api/v3/sessions.
 *
 * Reads the aggregated connection-state snapshot used by the session trust
 * center (Gmail, Google Calendar, browser session, …).
 *
 * Wave 6: integrates with backendStatus circuit breaker.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const API_BASE = BACKEND_BASE_URL;

export type SessionStatus = "active" | "expired" | "needs_login" | "dormant" | "unknown";

export interface SessionConnection {
  id: string;
  label: string;
  connected: boolean;
  status: SessionStatus;
  account: string | null;
  last_used: number | null;
  reconnect?: { method: string | null; url: string | null };
}

export interface SessionsSnapshot {
  ts: number;
  connected_count: number;
  total: number;
  connections: SessionConnection[];
}

const DEFAULT: SessionsSnapshot = {
  ts: 0,
  connected_count: 0,
  total: 0,
  connections: [],
};

export function useSessions(pollMs = 15_000): {
  snapshot: SessionsSnapshot;
  online: boolean;
  refresh: () => Promise<void>;
} {
  const [snapshot, setSnapshot] = useState<SessionsSnapshot>(DEFAULT);
  const [online, setOnline] = useState<boolean>(true);
  const failuresRef = useRef(0);
  const delayRef = useRef(pollMs);

  const refresh = useCallback(async () => {
    if (backendStatus.getStatus() === "offline") {
      delayRef.current = Math.min(delayRef.current * 2, 120_000);
      return;
    }
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 7_000);
      const res = await fetch(`${API_BASE}/api/v3/sessions`, { signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as SessionsSnapshot;
      setSnapshot(body);
      setOnline(true);
      failuresRef.current = 0;
      delayRef.current = pollMs;
      backendStatus.recordSuccess();
    } catch (err) {
      failuresRef.current += 1;
      if (failuresRef.current >= 2) setOnline(false);
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      backendStatus.recordFailure(isAbort ? "timeout" : "connect");
      delayRef.current = Math.min(delayRef.current * 2, 120_000);
    }
  }, [pollMs]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (cancelled) return;
      await refresh();
      if (cancelled) return;
      timer = setTimeout(tick, delayRef.current);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  return { snapshot, online, refresh };
}
