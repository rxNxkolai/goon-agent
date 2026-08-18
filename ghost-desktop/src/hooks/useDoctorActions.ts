/**
 * useDoctorActions — fix-it actions for the Trust Center "Setup & health" Doctor.
 *
 * Honest, side-effect-light actions only:
 *   - reconnect: POST /api/v3/openclaw/reconnect, then recheck readiness.
 *   - recheck:   refetch the readiness probes (caller supplies the refetch).
 *   - addModelKey: navigate to Settings (ghost:navigate {view:"settings"}).
 *   - copyDiagnostics: copy the readiness JSON to the clipboard.
 *
 * Nothing here logs, echoes, or persists a model key. Reconnect speaks only to a
 * real backend endpoint and reports the true HTTP result. Auth pattern matches
 * useScheduler (supabase bearer when signed in, anon otherwise).
 */

import { useCallback, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";
import { toast } from "../lib/uiEvents";

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = {};
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* anon */ }
  return h;
}

export interface UseDoctorActionsReturn {
  /** True while a reconnect request is in flight (disable the button). */
  reconnecting: boolean;
  /**
   * POST /api/v3/openclaw/reconnect, then run the caller's recheck. Returns the
   * true outcome: the gateway respawns with whatever model key is in the .env,
   * so this is honest about a needed restart rather than faking success.
   */
  restartOpenclaw: (recheck: () => Promise<void>) => Promise<boolean>;
  /** Navigate to Settings so the tester can paste a model key. */
  addModelKey: () => void;
  /** Copy a diagnostics payload (readiness JSON) to the clipboard. */
  copyDiagnostics: (payload: unknown) => Promise<void>;
}

export function useDoctorActions(): UseDoctorActionsReturn {
  const [reconnecting, setReconnecting] = useState(false);

  const restartOpenclaw = useCallback(async (recheck: () => Promise<void>): Promise<boolean> => {
    if (reconnecting) return false;
    setReconnecting(true);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/openclaw/reconnect`, {
        method: "POST",
        headers: await authHeaders(),
      });
      if (res.ok) {
        toast("OpenClaw reconnect requested. Rechecking...", { type: "success" });
        await recheck();
        return true;
      }
      toast(`Reconnect failed (${res.status}). Check the backend.`, { type: "error" });
      return false;
    } catch {
      toast("Reconnect failed. Is the backend running?", { type: "error" });
      return false;
    } finally {
      setReconnecting(false);
    }
  }, [reconnecting]);

  const addModelKey = useCallback(() => {
    try {
      window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } }));
    } catch { /* no-op */ }
  }, []);

  const copyDiagnostics = useCallback(async (payload: unknown): Promise<void> => {
    const text = JSON.stringify(payload ?? {}, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      toast("Diagnostics copied to clipboard.", { type: "success" });
    } catch {
      toast("Could not copy. Clipboard access was denied.", { type: "error" });
    }
  }, []);

  return { reconnecting, restartOpenclaw, addModelKey, copyDiagnostics };
}
