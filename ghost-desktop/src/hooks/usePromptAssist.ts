/**
 * usePromptAssist, the composer "prompt assist" flow.
 *
 * One-tap text transforms that improve whatever the user has TYPED in the
 * composer before they send it. Each action takes the current input, runs a
 * quick on-device transform on the backend, and hands back the improved text
 * for the caller to drop into the composer. It NEVER sends: the user still hits
 * send.
 *
 * Endpoints:
 *   POST /api/v3/text/transform  {text, mode} -> {ok, text} | {ok:false, reason}
 *   GET  /api/v3/text/status     -> {available, modes, reason}
 *
 * Honest by construction:
 *   - If the route is not wired on this build (404) or no local model is
 *     reachable, `available` is false so the caller disables the control with a
 *     clear tooltip rather than showing a dead button.
 *   - On failure the hook returns ok:false with friendly copy and the caller
 *     leaves the user's text untouched.
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/** The four supported transforms. */
export type AssistMode = "rewrite" | "simplify" | "specific" | "shorter";

export interface AssistAction {
  mode: AssistMode;
  /** Short button label. */
  label: string;
  /** One-line tooltip describing what it does. */
  hint: string;
}

/** The small, useful action set, in display order. */
export const ASSIST_ACTIONS: AssistAction[] = [
  { mode: "rewrite", label: "Rewrite", hint: "Make it clearer and more polished" },
  { mode: "simplify", label: "Simplify", hint: "Say it in plainer language" },
  { mode: "specific", label: "More specific", hint: "Add concrete detail and structure" },
  { mode: "shorter", label: "Shorter", hint: "Tighten it and cut filler" },
];

export interface TransformResult {
  ok: boolean;
  text?: string;
  /** Friendly copy on failure, ready to show in a toast. */
  error?: string;
}

export interface UsePromptAssistReturn {
  /** false when the route is not wired or no local model is reachable. */
  available: boolean;
  /** Why it is unavailable, as a friendly tooltip line. */
  unavailableHint: string;
  /** The mode currently running, or null when idle. Drives the loading state. */
  pending: AssistMode | null;
  /**
   * Run a transform on `text`. Resolves with the improved text on success, or
   * ok:false (with friendly `error`) on failure. Never sends; the caller decides
   * what to do with the result. A no-op (ok:false) when text is empty or another
   * transform is already running.
   */
  transform: (text: string, mode: AssistMode) => Promise<TransformResult>;
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch {
    /* localhost single-user; dev-token principal still resolves server-side */
  }
  return h;
}

const UNAVAILABLE_DEFAULT = "Prompt assist needs a local model. Switch one on in Settings.";

export function usePromptAssist(): UsePromptAssistReturn {
  const [available, setAvailable] = useState(false);
  const [unavailableHint, setUnavailableHint] = useState(UNAVAILABLE_DEFAULT);
  const [pending, setPending] = useState<AssistMode | null>(null);
  const alive = useRef(true);

  // Probe availability once on mount so the control can disable honestly. A
  // failed probe simply leaves the control disabled (never a dead button).
  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/text/status`, {
          headers: await authHeaders(),
        });
        if (!alive.current) return;
        if (res.status === 404) {
          setAvailable(false);
          setUnavailableHint("Prompt assist is not available on this build.");
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { available?: boolean };
          setAvailable(Boolean(data.available));
          if (!data.available) setUnavailableHint(UNAVAILABLE_DEFAULT);
        }
      } catch {
        if (alive.current) {
          setAvailable(false);
          setUnavailableHint(UNAVAILABLE_DEFAULT);
        }
      }
    })();
    return () => { alive.current = false; };
  }, []);

  const transform = useCallback(
    async (text: string, mode: AssistMode): Promise<TransformResult> => {
      const trimmed = (text ?? "").trim();
      if (!trimmed) return { ok: false };
      // Guard against double-fire while a transform is in flight.
      if (pending) return { ok: false };

      setPending(mode);
      try {
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/text/transform`, {
          method: "POST",
          headers: await authHeaders(),
          body: JSON.stringify({ text: trimmed, mode }),
        });
        if (res.status === 404) {
          if (alive.current) {
            setAvailable(false);
            setUnavailableHint("Prompt assist is not available on this build.");
          }
          return { ok: false, error: "Prompt assist is not available on this build." };
        }
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean; text?: string; reason?: string; detail?: string;
        };
        if (!res.ok || data.ok === false || !data.text) {
          // no_local_model is an honest, expected state: keep the control off.
          if (data.reason === "no_local_model" && alive.current) {
            setAvailable(false);
            setUnavailableHint(UNAVAILABLE_DEFAULT);
          }
          const error = friendlyError(data.reason ?? res.status, "local prompt assist");
          return { ok: false, error };
        }
        return { ok: true, text: data.text };
      } catch (e) {
        return { ok: false, error: friendlyError(e, "local prompt assist") };
      } finally {
        if (alive.current) setPending(null);
      }
    },
    [pending],
  );

  return { available, unavailableHint, pending, transform };
}
