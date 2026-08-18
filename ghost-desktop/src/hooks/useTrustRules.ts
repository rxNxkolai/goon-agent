/**
 * useTrustRules — scoped "trust this action" standing rules.
 *
 * Backs the promote-from-approval UI. A trust rule lets Vance auto-proceed a
 * single SAFE, reversible browser action on ONE domain without asking again.
 * The backend is deny-by-default: payment / login / credential / download /
 * upload / destructive classes are NEVER rule-able and the create call returns
 * HTTP 400 for them — this hook surfaces that honestly and never fakes success.
 *
 * Endpoints: GET/POST /api/v3/trust/rules, DELETE /api/v3/trust/rules/{id},
 * GET /api/v3/trust/status (ruleable + never-ruleable class lists).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export interface TrustRule {
  id: string;
  domain: string;
  action_class: string;
  created_at: number;
  expires_at: number | null;
  max_uses: number | null;
  uses: number;
  active: boolean;
}

export interface UseTrustRulesReturn {
  rules: TrustRule[];
  ruleableClasses: string[];
  neverRuleable: string[];
  loading: boolean;
  error: string | null;
  isRuleable: (actionClass: string | null | undefined) => boolean;
  addRule: (domain: string, actionClass: string) => Promise<{ ok: boolean; error?: string }>;
  revokeRule: (id: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* anon */ }
  return h;
}

export function useTrustRules(): UseTrustRulesReturn {
  const [rules, setRules] = useState<TrustRule[]>([]);
  const [ruleableClasses, setRuleable] = useState<string[]>([]);
  const [neverRuleable, setNever] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [rulesRes, statusRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/trust/rules`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/trust/status`, { headers }),
      ]);
      const rulesBody = (await rulesRes.json()) as { rules?: TrustRule[] };
      const statusBody = (await statusRes.json()) as {
        ruleable_classes?: string[]; never_ruleable?: string[];
      };
      if (!alive.current) return;
      setRules(rulesBody.rules ?? []);
      setRuleable(statusBody.ruleable_classes ?? []);
      setNever(statusBody.never_ruleable ?? []);
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "trust"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const isRuleable = useCallback(
    (ac: string | null | undefined): boolean =>
      !!ac && ruleableClasses.includes(ac) && !neverRuleable.includes(ac),
    [ruleableClasses, neverRuleable],
  );

  const addRule = useCallback(async (domain: string, actionClass: string) => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/trust/rules`, {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ domain, action_class: actionClass }),
      });
      if (!res.ok) {
        // Keep the backend's plain-language refusal reason (deny-by-default
        // classes explain themselves); otherwise map the status to friendly copy.
        const body = (await res.json().catch(() => ({}))) as { detail?: string };
        return { ok: false, error: body.detail ?? friendlyError(res.status, "trust") };
      }
      await refresh();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: friendlyError(e, "trust") };
    }
  }, [refresh]);

  const revokeRule = useCallback(async (id: string) => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/trust/rules/${id}`, {
        method: "DELETE", headers: await authHeaders(),
      });
      if (res.ok) await refresh();
      return res.ok;
    } catch {
      return false;
    }
  }, [refresh]);

  return {
    rules, ruleableClasses, neverRuleable, loading, error,
    isRuleable, addRule, revokeRule, refresh,
  };
}

/** Parse a host from a URL/destination string (best-effort, no throw). */
export function domainOf(urlOrDomain: string | null | undefined): string {
  if (!urlOrDomain) return "";
  const s = urlOrDomain.trim();
  try {
    const u = new URL(s.includes("://") ? s : `https://${s}`);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return s.replace(/^www\./, "").split("/")[0];
  }
}
