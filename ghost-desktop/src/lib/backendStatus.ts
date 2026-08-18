/**
 * backendStatus — central circuit-breaker singleton.
 *
 * All fetch hooks consult this store before making requests and report
 * success/failure back into it.  A single "probe" timer fires every 15 s
 * while offline, hitting /api/v3/health directly.  On the first success the
 * status flips back to "online" and all pollers resume at their normal
 * cadence.
 *
 * Thresholds (conservative — tuned for localhost)
 *   • 3 consecutive connect failures  → offline
 *   • 5 total connect failures in 30 s → offline
 *   • 1 success while offline          → online (counters reset)
 */

import { useEffect, useState } from "react";

export type BackendStatus = "online" | "degraded" | "offline" | "unknown";

type FailureKind = "connect" | "5xx" | "timeout";

type Subscriber = (s: BackendStatus) => void;

const PROBE_INTERVAL_MS = 15_000;
const CONSECUTIVE_THRESHOLD = 3;
const WINDOW_THRESHOLD = 5;
const WINDOW_MS = 30_000;

function createBackendStatusStore() {
  let status: BackendStatus = "unknown";
  let consecutiveFailures = 0;
  const failureTimestamps: number[] = [];
  const subscribers: Set<Subscriber> = new Set();
  let probeTimer: ReturnType<typeof setTimeout> | null = null;

  function notify() {
    for (const fn of subscribers) fn(status);
  }

  function setStatus(s: BackendStatus) {
    if (status === s) return;
    status = s;
    notify();
  }

  function getStatus(): BackendStatus {
    return status;
  }

  function subscribe(fn: Subscriber): () => void {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function recordSuccess() {
    consecutiveFailures = 0;
    failureTimestamps.length = 0;
    stopProbe();
    setStatus("online");
  }

  function recordFailure(kind: FailureKind) {
    // Only "connect" failures count toward the circuit breaker thresholds.
    // 5xx and timeout still increment consecutive, but we don't want a single
    // slow endpoint to mark every hook offline.
    if (kind === "connect") {
      consecutiveFailures += 1;
      const now = Date.now();
      failureTimestamps.push(now);
      // Prune timestamps outside the window
      while (failureTimestamps.length > 0 && now - failureTimestamps[0]! > WINDOW_MS) {
        failureTimestamps.shift();
      }
    } else {
      consecutiveFailures += 1;
    }

    const shouldTrip =
      consecutiveFailures >= CONSECUTIVE_THRESHOLD ||
      failureTimestamps.length >= WINDOW_THRESHOLD;

    if (shouldTrip && status !== "offline") {
      setStatus("offline");
      startProbe();
    }
  }

  // ── Probe timer ─────────────────────────────────────────────────────────────

  // BACKEND_BASE_URL is a live string — Symbol.toPrimitive resolves on read.
  // Importing from ../lib/backendConfig would create a circular dependency
  // (backendStatus is consumed inside backendConfig's discovery path), so we
  // mirror its env-resolution logic here. The Electron-discovered URL is
  // owned by backendConfig; this prober only needs a static fallback.
  const API_BASE =
    (import.meta.env.VITE_GHOST_CORE_URL as string | undefined) ||
    "http://localhost:5055";

  function stopProbe() {
    if (probeTimer !== null) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
  }

  function startProbe() {
    if (probeTimer !== null) return; // already running
    scheduleProbe();
  }

  function scheduleProbe() {
    probeTimer = setTimeout(() => {
      probeTimer = null;
      void runProbe();
    }, PROBE_INTERVAL_MS);
  }

  async function runProbe() {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 5_000);
      const res = await fetch(`${API_BASE}/api/v3/health`, { signal: ctrl.signal });
      clearTimeout(tid);
      if (res.ok) {
        recordSuccess();
        return;
      }
    } catch {
      // still offline — schedule next probe
    }
    if (status === "offline") scheduleProbe();
  }

  return { getStatus, setStatus, subscribe, recordSuccess, recordFailure };
}

export const backendStatus = createBackendStatusStore();

/**
 * React hook — subscribes to backendStatus and re-renders on change.
 */
export function useBackendStatus(): BackendStatus {
  const [s, setS] = useState<BackendStatus>(() => backendStatus.getStatus());

  useEffect(() => {
    // Sync in case status changed between render and effect
    setS(backendStatus.getStatus());
    return backendStatus.subscribe(setS);
  }, []);

  return s;
}
