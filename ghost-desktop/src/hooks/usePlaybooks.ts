/**
 * usePlaybooks, installable automation Playbooks (the seeded north-star loops).
 *
 * A Playbook bundles a trigger, a watched source, a safety boundary, and a plan
 * into one installable unit. Connectors are an OPTIONAL fast path: a Playbook
 * can run through the browser-use / computer-use path without any API connector.
 * Installing a Playbook never starts real unattended action: it installs paused
 * and dry-run until the live flag and a funded model are on. Missing connectors
 * (if any) are listed plainly; the browser path is always offered as the fallback.
 *
 * Endpoints: GET /api/v3/playbooks, POST /api/v3/playbooks/{id}/install,
 * /playbooks/{id}/uninstall.
 *
 * If the backend route is not yet wired, the hook surfaces a "not configured"
 * state instead of inventing playbooks.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export interface Playbook {
  id: string;
  title: string;
  summary: string;
  watches: string;          // what it watches
  boundary: string;         // safety boundary, plain language
  needs: string[];          // capabilities it would use (connectors optional)
  connectors_optional: boolean;  // true when a browser-use path exists
  installed: boolean;
  install_state?: string;   // paused | dry_run | sandbox | needs_model
}

export interface InstallResult {
  installed?: boolean;
  state?: string;           // paused | dry_run | sandbox | needs_model | not_configured
  reason?: string;
  missing?: string[];       // connectors not configured (browser path still works)
  detail?: string;
}

export interface UsePlaybooksReturn {
  playbooks: Playbook[];
  available: boolean;       // false when backend route not wired yet
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  install: (id: string) => Promise<InstallResult | null>;
  uninstall: (id: string) => Promise<void>;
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

export function usePlaybooks(): UsePlaybooksReturn {
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/playbooks`, { headers: await authHeaders() });
      if (!alive.current) return;
      if (res.status === 404) {
        setPlaybooks([]);
        setAvailable(false);
        return;
      }
      const body = (await res.json()) as { playbooks?: Playbook[] };
      setPlaybooks(body.playbooks ?? []);
      setAvailable(true);
    } catch (e) {
      // A network error is NOT an empty backend. Mark unavailable so the view
      // shows the "not configured / unreachable" state, not "no playbooks".
      if (alive.current) {
        setError(friendlyError(e, "playbooks"));
        setAvailable(false);
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const install = useCallback(async (id: string): Promise<InstallResult | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/playbooks/${id}/install`, {
        method: "POST", headers: await authHeaders(),
      });
      if (res.status === 404) {
        await refresh();
        return { installed: false, state: "not_configured", reason: "not_configured" };
      }
      const body = (await res.json()) as { receipt?: InstallResult } & InstallResult;
      await refresh();
      return body.receipt ?? body ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const uninstall = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/playbooks/${id}/uninstall`, {
      method: "POST", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  return { playbooks, available, loading, error, refresh, install, uninstall };
}
