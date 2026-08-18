/**
 * useDesktopOperator, computer-use (beta) status + proposed-action approvals (T2).
 *
 * Computer use lets Vance see and drive the desktop. It is OFF unless the server
 * turns it on (VANCE_DESKTOP_OPERATOR_BETA) and a model is configured. This hook
 * reports that honestly:
 *   - "enabled":      the beta flag is on and a model is set; actions can run.
 *   - "needs_model":  the flag is on but there is no model to think with.
 *   - "beta_disabled": the server flag is off; the feature cannot run here.
 *
 * Every desktop action is proposed first, with an annotated screenshot, and only
 * runs after you approve it. Nothing acts silently.
 *
 * Endpoints:
 *   GET  /api/v3/desktop/status
 *   POST /api/v3/desktop/task            {instruction}
 *   POST /api/v3/desktop/{id}/approve
 *   POST /api/v3/desktop/{id}/reject
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/** Honest top-level state of the computer-use beta. */
export type DesktopState = "enabled" | "needs_model" | "beta_disabled" | "unavailable";

/** Visibility mode the operator runs in, when the backend reports it. */
export type DesktopVisibility = "silent" | "annotated" | "unknown";

export interface DesktopStatus {
  state: DesktopState;
  /** True only when the server beta flag is on. */
  beta_enabled: boolean;
  /** True when a model is configured (so actions can be planned). */
  model_ready: boolean;
  /** Whether runs are shown on screen (annotated) or run silently. */
  visibility: DesktopVisibility;
  /** Plain line for the UI, backend-provided when present. */
  note?: string | null;
  /** false when the route is not wired on this build. */
  available: boolean;
}

/** One proposed desktop action awaiting approval. */
export interface DesktopProposal {
  id: string;
  /** What the action will do, in plain language. */
  summary: string;
  /** The kind of action, e.g. "click" | "type" | "open_app". */
  action?: string;
  /** Relative path to the annotated screenshot (combine with screenshotUrl). */
  screenshot?: string | null;
  /** Plain target description, e.g. the button or field. */
  target?: string | null;
  created_at?: number | string;
}

export interface DesktopDecisionResult {
  ok: boolean;
  status: string;
  detail: string;
}

export interface UseDesktopOperatorReturn {
  status: DesktopStatus | null;
  proposals: DesktopProposal[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Approve a proposed action by id. The backend re-checks every gate. */
  approve: (id: string) => Promise<DesktopDecisionResult>;
  /** Reject a proposed action by id. */
  reject: (id: string) => Promise<DesktopDecisionResult>;
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* localhost single-user; principal still resolves */ }
  return h;
}

/** Map a raw status payload to our honest DesktopState. */
function resolveState(raw: Record<string, unknown>): DesktopState {
  // Prefer an explicit backend state when it sends one we recognize.
  const explicit = String(raw.state ?? raw.status ?? "").toLowerCase();
  if (explicit === "enabled" || explicit === "needs_model" || explicit === "beta_disabled") {
    return explicit as DesktopState;
  }
  const betaEnabled = Boolean(raw.beta_enabled ?? raw.enabled ?? raw.beta);
  const modelReady = Boolean(raw.model_ready ?? raw.has_model ?? raw.model);
  if (!betaEnabled) return "beta_disabled";
  if (!modelReady) return "needs_model";
  return "enabled";
}

function toVisibility(raw: unknown): DesktopVisibility {
  const s = String(raw ?? "").toLowerCase();
  if (s === "silent" || s === "annotated") return s;
  return "unknown";
}

function toProposal(raw: Record<string, unknown>): DesktopProposal {
  return {
    id: String(raw.id ?? raw.task_id ?? raw.action_id ?? ""),
    summary: String(raw.summary ?? raw.description ?? raw.instruction ?? "Proposed action"),
    action: raw.action ? String(raw.action) : (raw.kind ? String(raw.kind) : undefined),
    screenshot: (raw.screenshot as string | null | undefined)
      ?? (raw.annotated_screenshot as string | null | undefined)
      ?? (raw.image as string | null | undefined)
      ?? null,
    target: (raw.target as string | null | undefined) ?? null,
    created_at: (raw.created_at as number | string | undefined) ?? undefined,
  };
}

export function useDesktopOperator(): UseDesktopOperatorReturn {
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [proposals, setProposals] = useState<DesktopProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/desktop/status`, {
        headers: await authHeaders(),
      });
      if (!alive.current) return;
      if (res.status === 404) {
        setStatus({
          state: "unavailable", beta_enabled: false, model_ready: false,
          visibility: "unknown", available: false,
        });
        setProposals([]);
        return;
      }
      if (!res.ok) {
        setError(friendlyError(res.status, "desktop"));
        return;
      }
      const raw = (await res.json()) as Record<string, unknown>;
      setStatus({
        state: resolveState(raw),
        beta_enabled: Boolean(raw.beta_enabled ?? raw.enabled ?? raw.beta),
        model_ready: Boolean(raw.model_ready ?? raw.has_model ?? raw.model),
        visibility: toVisibility(raw.visibility ?? raw.mode),
        note: (raw.note as string | null | undefined) ?? null,
        available: true,
      });
      const rawProposals = (Array.isArray(raw.proposals) ? raw.proposals
        : Array.isArray(raw.pending) ? raw.pending
        : Array.isArray(raw.actions) ? raw.actions
        : []) as Record<string, unknown>[];
      setProposals(rawProposals.map(toProposal).filter((p) => p.id));
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "desktop"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const decide = useCallback(async (
    id: string,
    verb: "approve" | "reject",
  ): Promise<DesktopDecisionResult> => {
    try {
      const res = await fetch(
        `${BACKEND_BASE_URL}/api/v3/desktop/${encodeURIComponent(id)}/${verb}`,
        { method: "POST", headers: await authHeaders() },
      );
      const body = (await res.json().catch(() => ({}))) as
        { ok?: boolean; status?: string; detail?: string; error?: string };
      // Optimistically drop the decided proposal from the list.
      setProposals((prev) => prev.filter((p) => p.id !== id));
      if (!res.ok) {
        return { ok: false, status: body.status ?? `http-${res.status}`, detail: body.detail ?? body.error ?? "" };
      }
      return {
        ok: body.ok !== false,
        status: body.status ?? (verb === "approve" ? "approved" : "rejected"),
        detail: body.detail ?? "",
      };
    } catch (e) {
      return { ok: false, status: "error", detail: e instanceof Error ? e.message : "request failed" };
    }
  }, []);

  const approve = useCallback((id: string) => decide(id, "approve"), [decide]);
  const reject = useCallback((id: string) => decide(id, "reject"), [decide]);

  return { status, proposals, loading, error, refresh, approve, reject };
}
