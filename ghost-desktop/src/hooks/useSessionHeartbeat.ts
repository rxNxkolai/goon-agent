/**
 * useSessionHeartbeat — fires POST /api/v3/sessions/heartbeat on mount,
 * then every 5 minutes while the document has focus.
 *
 * Respects the circuit breaker: skips requests when backend is offline.
 */

import { useEffect } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const SESSION_KEY = "ghost_session_id";
const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

function getSessionId(): string {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return "unknown";
  }
}

async function sendHeartbeat(appVersion: string): Promise<void> {
  if (backendStatus.getStatus() === "offline") return;
  if (!document.hasFocus()) return;

  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 5_000);
    await fetch(`${BACKEND_BASE_URL}/api/v3/sessions/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: getSessionId(),
        app_version: appVersion,
        platform: navigator.platform,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch {
    // Non-blocking — heartbeat failure is silent
  }
}

export function useSessionHeartbeat(appVersion: string): void {
  useEffect(() => {
    // Initial heartbeat on mount
    void sendHeartbeat(appVersion);

    const timer = setInterval(() => {
      void sendHeartbeat(appVersion);
    }, HEARTBEAT_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [appVersion]);
}
