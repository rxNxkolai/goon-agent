/**
 * useBackendHealth — Wave 5.1 live health poller for /api/v3/health.
 *
 * Surfaces:
 *   - whether the backend is reachable (online)
 *   - which provider is currently active
 *   - missing API key hints
 *   - 24h spend + call count
 *
 * Intended for a subtle status pill + the Settings summary rail. Not a
 * dashboard — this exposes just enough truth to avoid surprises.
 *
 * Wave 6: integrates with backendStatus circuit breaker — skips fetch when
 * globally offline and delegates console suppression to the shared store.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { backendStatus } from "../lib/backendStatus";

const API_BASE = BACKEND_BASE_URL;

export interface BackendHealth {
  ok: boolean;
  ts: number;
  providerMode: "fallback" | "single" | "error" | "unknown";
  activeProvider: string | null;
  providerModel: string | null;
  chain: Array<{
    provider: string;
    model: string;
    cooling: boolean;
    cooldown_until: number | null;
    consecutive_failures: number;
  }>;
  apiKeys: { openai: boolean; anthropic: boolean };
  apiKeyHint?: string;
  cost24hUsd: number;
  calls24h: number;
  runnerRunning: boolean;
}

const DEFAULT: BackendHealth = {
  ok: false,
  ts: 0,
  providerMode: "unknown",
  activeProvider: null,
  providerModel: null,
  chain: [],
  apiKeys: { openai: false, anthropic: false },
  cost24hUsd: 0,
  calls24h: 0,
  runnerRunning: false,
};

export function useBackendHealth(pollMs = 10_000): {
  health: BackendHealth;
  online: boolean;
  refresh: () => Promise<void>;
} {
  const [health, setHealth] = useState<BackendHealth>(DEFAULT);
  const [online, setOnline] = useState<boolean>(false);
  const failuresRef = useRef(0);
  const delayRef = useRef(pollMs);

  const refresh = useCallback(async () => {
    // Skip fetch when circuit breaker says offline; the probe in backendStatus
    // will re-enable pollers once the backend comes back.
    if (backendStatus.getStatus() === "offline") {
      delayRef.current = Math.min(delayRef.current * 2, 120_000);
      return;
    }
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 7_000);
      const res = await fetch(`${API_BASE}/api/v3/health`, { signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json() as Record<string, unknown>;
      const checks = (body.checks ?? {}) as Record<string, unknown>;
      const provider = (checks.provider ?? {}) as Record<string, unknown>;
      const apiKeys = (checks.api_keys ?? {}) as Record<string, unknown>;
      const telemetry = (checks.telemetry ?? {}) as Record<string, unknown>;
      const runner = (checks.runner ?? {}) as Record<string, unknown>;

      setHealth({
        ok: !!body.ok,
        ts: typeof body.ts === "number" ? body.ts : Date.now() / 1000,
        providerMode: (provider.mode as BackendHealth["providerMode"]) ?? "unknown",
        activeProvider: typeof provider.active === "string" ? provider.active : null,
        providerModel: typeof provider.model === "string" ? provider.model : null,
        chain: Array.isArray(provider.chain) ? (provider.chain as BackendHealth["chain"]) : [],
        apiKeys: {
          openai: !!apiKeys.openai,
          anthropic: !!apiKeys.anthropic,
        },
        apiKeyHint: typeof apiKeys.hint === "string" ? apiKeys.hint : undefined,
        cost24hUsd: typeof telemetry.cost_24h_usd === "number" ? telemetry.cost_24h_usd : 0,
        calls24h: typeof telemetry.calls_24h === "number" ? telemetry.calls_24h : 0,
        runnerRunning: !!runner.running,
      });
      setOnline(true);
      failuresRef.current = 0;
      delayRef.current = pollMs;
      backendStatus.recordSuccess();
    } catch (err) {
      failuresRef.current += 1;
      if (failuresRef.current >= 2) {
        setOnline(false);
      }
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      const kind = isAbort ? "timeout" : "connect";
      const alreadyOffline = backendStatus.getStatus() === "offline";
      if (!alreadyOffline) {
        console.warn("[ghost] useBackendHealth: backend unreachable");
      }
      backendStatus.recordFailure(kind);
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

  return { health, online, refresh };
}
