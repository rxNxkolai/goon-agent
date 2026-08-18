/**
 * eventLogger — global event buffer + batch flush to /api/v3/events.
 *
 * - Buffers up to 50 events in memory + localStorage ghost_event_queue.
 * - Flushes every 30s, on buffer-full, and on beforeunload.
 * - Skips flush when backendStatus is offline (non-blocking).
 * - Attaches app_version, platform, session_id to every event.
 * - On 413/400: drops buffer and logs diagnostics instead of retrying.
 */

import { BACKEND_BASE_URL } from "./backendConfig";
import { backendStatus } from "./backendStatus";

const QUEUE_KEY = "ghost_event_queue";
const SESSION_KEY = "ghost_session_id";
const OPT_OUT_KEY = "ghost_telemetry_opt_out";
const MAX_BUFFER = 50;
const FLUSH_INTERVAL_MS = 30_000;

// ── Session ID: one per tab, persists in sessionStorage ──────────────────────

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

// ── App version: cached from window.electronAPI or env ───────────────────────

let _appVersion = "dev";

async function resolveAppVersion(): Promise<string> {
  if (_appVersion !== "dev") return _appVersion;
  try {
    const api = (window as any).electronAPI;
    if (typeof api?.getVersion === "function") {
      _appVersion = await api.getVersion();
    } else {
      _appVersion = (import.meta as any).env?.VITE_APP_VERSION ?? "dev";
    }
  } catch {
    _appVersion = "dev";
  }
  return _appVersion;
}

// ── Event shape ───────────────────────────────────────────────────────────────

export interface GhostEvent {
  event_type: string;
  session_id: string;
  app_version: string;
  platform: string;
  ts: string;
  payload?: Record<string, unknown>;
}

// ── Internal queue ────────────────────────────────────────────────────────────

let memQueue: GhostEvent[] = [];

// ── Telemetry opt-out (privacy-first; user-controlled) ──────────────────────
// First-Tester Wave 2026-04-27: testers can disable event collection in
// Settings -> Privacy. When opted out, logEvent() is a no-op and any
// persisted queue is dropped immediately.

export function isTelemetryOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTelemetryOptOut(value: boolean): void {
  try {
    if (value) {
      localStorage.setItem(OPT_OUT_KEY, "1");
      memQueue = [];
      try { localStorage.removeItem(QUEUE_KEY); } catch { /* ignore */ }
    } else {
      localStorage.removeItem(OPT_OUT_KEY);
    }
  } catch {
    // storage unavailable — ignore
  }
}

function loadQueue(): GhostEvent[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as GhostEvent[];
  } catch {
    return [];
  }
}

function saveQueue(q: GhostEvent[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch {
    // storage full — drop silently
  }
}

function mergeQueues(): GhostEvent[] {
  const persisted = loadQueue();
  // Merge: persisted first, then in-memory (dedup by ts + event_type is best-effort)
  const merged = [...persisted];
  for (const e of memQueue) {
    if (!merged.some((p) => p.ts === e.ts && p.event_type === e.event_type)) {
      merged.push(e);
    }
  }
  return merged;
}

// ── Core logEvent ─────────────────────────────────────────────────────────────

export function logEvent(eventType: string, payload?: Record<string, unknown>): void {
  if (isTelemetryOptedOut()) return;
  const event: GhostEvent = {
    event_type: eventType,
    session_id: getSessionId(),
    app_version: _appVersion,
    platform: navigator.platform,
    ts: new Date().toISOString(),
    payload,
  };

  memQueue.push(event);

  // Keep in-memory queue bounded
  if (memQueue.length > MAX_BUFFER) {
    memQueue = memQueue.slice(-MAX_BUFFER);
    // Buffer full — flush immediately (fire-and-forget)
    void flushEvents();
  }

  // Persist immediately so events survive renderer crash
  saveQueue(mergeQueues());

  // Resolve app version async for the next events if still on default
  if (_appVersion === "dev") {
    void resolveAppVersion();
  }
}

// ── Flush ─────────────────────────────────────────────────────────────────────

export async function flushEvents(): Promise<void> {
  if (isTelemetryOptedOut()) return;
  if (backendStatus.getStatus() === "offline") return;

  const queue = mergeQueues();
  if (queue.length === 0) return;

  // Optimistically clear so concurrent flushes don't double-send
  memQueue = [];
  saveQueue([]);

  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 8_000);
    const res = await fetch(`${BACKEND_BASE_URL}/api/v3/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: queue }),
      signal: ctrl.signal,
    });
    clearTimeout(tid);

    if (res.status === 413 || res.status === 400) {
      // Drop unrecoverable batch, log diagnostics
      console.warn("[eventLogger] Dropping event batch (status", res.status, ")");
      return;
    }

    if (!res.ok) {
      // Put events back — backend may recover
      memQueue = [...queue, ...memQueue];
      saveQueue(mergeQueues());
    }
  } catch {
    // Network error — put events back
    memQueue = [...queue, ...memQueue];
    // Trim to max
    if (memQueue.length > MAX_BUFFER) memQueue = memQueue.slice(-MAX_BUFFER);
    saveQueue(mergeQueues());
  }
}

// ── Auto-flush: every 30s + beforeunload ─────────────────────────────────────

let _flushTimer: ReturnType<typeof setInterval> | null = null;

function startAutoFlush(): void {
  if (_flushTimer !== null) return;
  _flushTimer = setInterval(() => { void flushEvents(); }, FLUSH_INTERVAL_MS);
  window.addEventListener("beforeunload", () => { void flushEvents(); });
}

// Load any persisted events from a previous session into the queue on boot
function hydrateFromStorage(): void {
  const persisted = loadQueue();
  if (persisted.length > 0) {
    memQueue = [...persisted, ...memQueue];
    if (memQueue.length > MAX_BUFFER) memQueue = memQueue.slice(-MAX_BUFFER);
  }
}

hydrateFromStorage();
startAutoFlush();
void resolveAppVersion();
