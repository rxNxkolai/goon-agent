/**
 * useAgentReach — consent + live status for the OPTIONAL, CONSENT-GATED
 * Agent-Reach research tool.
 *
 * Agent-Reach (github.com/Panniantong/Agent-Reach) is a user-installed CLI that
 * researches the web and social platforms without paid APIs. Vance does NOT
 * bundle it. It is DISABLED BY DEFAULT and only runs after the user flips the
 * consent toggle here, because it shells the user's installed CLI and some
 * platform backends use the user's social-account cookies (account-ban risk).
 *
 * Honest states only. This hook reads two backend endpoints:
 *   - GET/POST /api/v3/search/agent-reach/consent  -> runtime consent flag
 *     (flips WITHOUT a server restart, mirrors the assign-permission flag).
 *   - GET      /api/v3/search/agent-reach/status    -> { installed, ready,
 *     reason, platforms:[{name,label,status,uses_cookies,message}], setup_hint }.
 *
 * No fabricated state: when the status call fails we surface that plainly and
 * keep consent OFF as the safe default.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";

export interface AgentReachPlatform {
  name: string;
  label: string;
  status: string; // "ok" | "off" | "warn" | "error" | "unknown"
  uses_cookies: boolean;
  message?: string;
}

export interface AgentReachStatus {
  installed: boolean;
  ready: boolean;
  consent_granted: boolean;
  reason: string | null;
  platforms: AgentReachPlatform[];
  any_platform_up?: boolean;
  setup_hint: string;
}

export interface UseAgentReachReturn {
  status: AgentReachStatus | null;
  consentGranted: boolean;
  loading: boolean;
  busy: boolean;
  /** non-null when the live status could not be loaded */
  error: string | null;
  setConsent: (granted: boolean) => Promise<void>;
  refresh: () => Promise<void>;
}

const EMPTY: AgentReachStatus = {
  installed: false,
  ready: false,
  consent_granted: false,
  reason: null,
  platforms: [],
  setup_hint: "",
};

export function useAgentReach(
  session: Session | null,
  getAuthHeaders: () => Record<string, string>,
): UseAgentReachReturn {
  const [status, setStatus] = useState<AgentReachStatus | null>(null);
  const [consentGranted, setConsentGranted] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/search/agent-reach/status`, {
        method: "GET",
        headers: getAuthHeaders(),
      });
      if (!res.ok) throw new Error(`status unavailable (${res.status})`);
      const data = (await res.json()) as Partial<AgentReachStatus>;
      if (!alive.current) return;
      const next: AgentReachStatus = {
        installed: Boolean(data.installed),
        ready: Boolean(data.ready),
        consent_granted: Boolean(data.consent_granted),
        reason: typeof data.reason === "string" ? data.reason : null,
        platforms: Array.isArray(data.platforms) ? data.platforms : [],
        any_platform_up: Boolean(data.any_platform_up),
        setup_hint: typeof data.setup_hint === "string" ? data.setup_hint : "",
      };
      setStatus(next);
      setConsentGranted(next.consent_granted);
    } catch (e) {
      if (!alive.current) return;
      // Stay honest: keep consent OFF as the safe default and say the live
      // status could not be loaded.
      setStatus(EMPTY);
      setConsentGranted(false);
      setError(friendlyError(e, "connectors"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [getAuthHeaders]);

  const setConsent = useCallback(
    async (granted: boolean) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/search/agent-reach/consent`, {
          method: "POST",
          headers: { ...getAuthHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ granted }),
        });
        if (!res.ok) throw new Error(`could not update consent (${res.status})`);
        const data = (await res.json()) as { granted?: boolean };
        if (!alive.current) return;
        setConsentGranted(Boolean(data.granted));
        // Re-pull status so platform availability reflects the new consent.
        await refresh();
      } catch (e) {
        if (!alive.current) return;
        setError(friendlyError(e, "connectors"));
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [getAuthHeaders, refresh],
  );

  useEffect(() => {
    alive.current = true;
    if (!session) {
      setStatus(EMPTY);
      setConsentGranted(false);
      setLoading(false);
      return () => {
        alive.current = false;
      };
    }
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [session, refresh]);

  return { status, consentGranted, loading, busy, error, setConsent, refresh };
}
