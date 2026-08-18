/**
 * useAutonomy, the Governor control surface for unattended loops.
 *
 * One hook for the trust layer of Automations:
 *   - status: approval-policy mode + supported modes + the scopes feature
 *     flag + the kill switch. Polled every 30s so a pause lands everywhere.
 *   - pauseAll / resumeAll: the kill switch. Paused means nothing dispatches
 *     unattended, anywhere, until you resume. Both return the state the
 *     backend read back from disk, so a failed write is reported honestly.
 *   - nightshift: the persisted, content-free dispatch ledger with counts
 *     by status and a "dispatched today" number.
 *   - setScheduleScope / setTriggerScope: grant or remove a Governor scope
 *     on one schedule or trigger. Passing null reverts the loop to the
 *     text-only sandbox.
 *   - seedFlagship: idempotently seed the flagship workflows. Data only,
 *     nothing fires until the live flags and the scopes flag are on.
 *
 * Honest posture: if the backend route is missing (404) the hook says so via
 * status.available, and the scopes feature flag is surfaced verbatim as
 * status.scopes_enabled. Nothing is hidden and nothing is faked.
 *
 * Endpoints: GET /api/v3/autonomy/status, POST /api/v3/autonomy/pause-all,
 * POST /api/v3/autonomy/resume-all, GET /api/v3/autonomy/nightshift-runs,
 * PATCH /api/v3/schedule/{id}/scope, PATCH /api/v3/triggers/{id}/scope,
 * POST /api/v3/schedule/seed-flagship.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/* ── types ───────────────────────────────────────────────────────────────── */

export const AUTONOMY_MODES = [
  "strict",
  "balanced",
  "scoped_autonomy",
  "full_autonomy_with_caps",
] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export type ModelTier = "eco_local" | "standard_cloud";
export type NotifyLevel = "always" | "meaningful" | "never";

/** The wire shape of a Governor scope grant (schedule/trigger `scope` field). */
export interface ScopePayload {
  mode: AutonomyMode;
  action_allowlist: string[];
  max_cost_usd_per_run: number;
  max_runs_per_day: number;
  window_start_hour: number | null;
  window_end_hour: number | null;
  model_tier: ModelTier;
  notify: NotifyLevel;
}

/** Loose form input: numbers may arrive as input-field strings. */
export interface ScopeForm {
  mode: string;
  action_allowlist: string[];
  max_cost_usd_per_run: number | string;
  max_runs_per_day: number | string;
  window_start_hour?: number | string | null;
  window_end_hour?: number | string | null;
  model_tier: string;
  notify: string;
}

/** The fixed allowlist options the UI offers. The last three are high risk:
 *  they run unattended only in scoped mode. */
export const SCOPE_ACTIONS: ReadonlyArray<{ id: string; label: string; highRisk: boolean }> = [
  { id: "summarize", label: "Summarize", highRisk: false },
  { id: "read", label: "Read", highRisk: false },
  { id: "search", label: "Search", highRisk: false },
  { id: "compose_text", label: "Compose text", highRisk: false },
  { id: "draft_email", label: "Draft email", highRisk: false },
  { id: "browser_navigate", label: "Browse the web", highRisk: false },
  { id: "create_file", label: "Create file", highRisk: false },
  { id: "send_email", label: "Send email", highRisk: true },
  { id: "post_content", label: "Post content", highRisk: true },
  { id: "delete_file", label: "Delete file", highRisk: true },
];

export interface AutonomyKillswitch {
  paused: boolean;
  reason: string;
  since_ts: number | null;
}

export interface AutonomyStatus {
  /** false when the backend route is not wired (404). */
  available: boolean;
  mode: string;
  supported_modes: string[];
  scopes_enabled: boolean;
  killswitch: AutonomyKillswitch;
  /** Month spend vs the account cap, when the backend reports it. */
  budget: { month_usd: number; cap_usd: number } | null;
}

export interface NightshiftRun {
  id: string;
  source: string;      // "schedule" | "trigger"
  source_id: string;
  task_id: string | null;
  status: string;      // dispatched | paused_killswitch | over_daily_cap | outside_window | error
  ts: number;          // epoch seconds
}

export interface NightshiftSummary {
  count: number;
  runs: NightshiftRun[];
  by_status: Record<string, number>;
  dispatched_today: number;
}

export interface SeedFlagshipResult {
  ok: boolean;
  created: Array<{ kind: string; id: string; name: string }>;
  skipped: string[];
  note?: string;
}

export interface UseAutonomyReturn {
  status: AutonomyStatus | null;
  nightshift: NightshiftSummary | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  pauseAll: (reason: string) => Promise<AutonomyKillswitch | null>;
  resumeAll: () => Promise<AutonomyKillswitch | null>;
  setScheduleScope: (id: string, scope: ScopePayload | null) => Promise<boolean>;
  setTriggerScope: (id: string, scope: ScopePayload | null) => Promise<boolean>;
  seedFlagship: () => Promise<SeedFlagshipResult | null>;
}

/* ── pure helpers (unit-tested, no fetch, no React) ──────────────────────── */

function toFiniteNumber(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Clamp an hour field into 0..23 (whole hours). Blank / invalid means null,
 *  but a real 0 stays 0 (midnight is a valid window edge). */
function clampHour(v: number | string | null | undefined): number | null {
  const n = toFiniteNumber(v);
  if (n === null) return null;
  return Math.min(23, Math.max(0, Math.floor(n)));
}

/**
 * Build a valid scope payload from loose form values.
 *
 * Clamps: budget is never below $0.01 (rounded to cents), runs/day is never
 * below 0 (whole runs, floored so a cap is never granted upward), window
 * hours land in 0..23 or null. Allowlist entries are trimmed, empties are
 * dropped, and duplicates are removed while keeping first-seen order.
 * Unknown mode/tier/notify values fall back to the safest option.
 */
export function buildScopePayload(form: ScopeForm): ScopePayload {
  const budgetRaw = toFiniteNumber(form.max_cost_usd_per_run);
  const budget = Math.max(0.01, Math.round((budgetRaw ?? 0.01) * 100) / 100);

  const runsRaw = toFiniteNumber(form.max_runs_per_day);
  const runs = Math.max(0, Math.floor(runsRaw ?? 0));

  const seen = new Set<string>();
  const allowlist: string[] = [];
  for (const raw of form.action_allowlist ?? []) {
    const entry = typeof raw === "string" ? raw.trim() : "";
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    allowlist.push(entry);
  }

  const mode: AutonomyMode = (AUTONOMY_MODES as readonly string[]).includes(form.mode)
    ? (form.mode as AutonomyMode)
    : "strict";
  const model_tier: ModelTier = form.model_tier === "standard_cloud" ? "standard_cloud" : "eco_local";
  const notify: NotifyLevel =
    form.notify === "always" || form.notify === "never" ? form.notify : "meaningful";

  return {
    mode,
    action_allowlist: allowlist,
    max_cost_usd_per_run: budget,
    max_runs_per_day: runs,
    window_start_hour: clampHour(form.window_start_hour),
    window_end_hour: clampHour(form.window_end_hour),
    model_tier,
    notify,
  };
}

/**
 * Read the `scope` field off a schedule/trigger row without widening those
 * hooks' types. Returns a normalized ScopePayload, or null when the row has
 * no grant (the text-only sandbox).
 */
export function readScope(entity: unknown): ScopePayload | null {
  if (!entity || typeof entity !== "object") return null;
  const raw = (entity as { scope?: unknown }).scope;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  return buildScopePayload({
    mode: String(s.mode ?? "strict"),
    action_allowlist: Array.isArray(s.action_allowlist) ? s.action_allowlist.map(String) : [],
    max_cost_usd_per_run: toFiniteNumber(s.max_cost_usd_per_run as number | string | null) ?? 0.01,
    max_runs_per_day: toFiniteNumber(s.max_runs_per_day as number | string | null) ?? 0,
    window_start_hour: s.window_start_hour as number | string | null | undefined,
    window_end_hour: s.window_end_hour as number | string | null | undefined,
    model_tier: String(s.model_tier ?? "eco_local"),
    notify: String(s.notify ?? "meaningful"),
  });
}

function normalizeKillswitch(raw: unknown): AutonomyKillswitch {
  const ks = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    paused: Boolean(ks.paused),
    reason: String(ks.reason ?? ""),
    since_ts: typeof ks.since_ts === "number" ? ks.since_ts : null,
  };
}

/* ── hook ────────────────────────────────────────────────────────────────── */

const POLL_INTERVAL_MS = 30_000;

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* anon */ }
  return h;
}

export function useAutonomy(): UseAutonomyReturn {
  const [status, setStatus] = useState<AutonomyStatus | null>(null);
  const [nightshift, setNightshift] = useState<NightshiftSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const headers = await authHeaders();
      const [stRes, nsRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/autonomy/status`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/autonomy/nightshift-runs?limit=100`, { headers }),
      ]);
      if (!alive.current) return;

      if (stRes.status === 404) {
        // Route not wired in this build. Stay honest, do not fabricate a switch.
        setStatus({
          available: false, mode: "strict", supported_modes: [],
          scopes_enabled: false,
          killswitch: { paused: false, reason: "", since_ts: null },
          budget: null,
        });
      } else if (stRes.ok) {
        const st = (await stRes.json()) as Record<string, unknown>;
        setStatus({
          available: true,
          mode: String(st.mode ?? "strict"),
          supported_modes: Array.isArray(st.supported_modes) ? st.supported_modes.map(String) : [],
          scopes_enabled: Boolean(st.scopes_enabled),
          killswitch: normalizeKillswitch(st.killswitch),
          budget: (() => {
            const b = st.account_budget as Record<string, unknown> | undefined;
            if (!b || typeof b !== "object") return null;
            const month = Number(b.month_usd ?? b.spent_usd);
            const cap = Number(b.cap_usd ?? b.monthly_cap_usd);
            return Number.isFinite(month) && Number.isFinite(cap) && cap > 0
              ? { month_usd: month, cap_usd: cap } : null;
          })(),
        });
      } else {
        setError(friendlyError(stRes.status, "autonomy"));
      }

      if (!alive.current) return;
      if (nsRes.ok) {
        const ns = (await nsRes.json()) as Record<string, unknown>;
        const runs = Array.isArray(ns.runs) ? (ns.runs as NightshiftRun[]) : [];
        setNightshift({
          count: typeof ns.count === "number" ? ns.count : runs.length,
          runs,
          by_status: (ns.by_status && typeof ns.by_status === "object"
            ? ns.by_status : {}) as Record<string, number>,
          dispatched_today: typeof ns.dispatched_today === "number" ? ns.dispatched_today : 0,
        });
      } else {
        // 404 or error: no ledger to show. The view stays quiet, not fake.
        setNightshift(null);
      }
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "autonomy"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const id = setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => { alive.current = false; clearInterval(id); };
  }, [refresh]);

  const pauseAll = useCallback(async (reason: string): Promise<AutonomyKillswitch | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/autonomy/pause-all`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ reason: reason.trim() || "manual" }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; killswitch?: unknown };
      if (!res.ok) return null;
      const ks = normalizeKillswitch(body.killswitch);
      if (alive.current) setStatus((s) => (s ? { ...s, killswitch: ks } : s));
      void refresh();
      return ks;
    } catch {
      return null;
    }
  }, [refresh]);

  const resumeAll = useCallback(async (): Promise<AutonomyKillswitch | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/autonomy/resume-all`, {
        method: "POST", headers: await authHeaders(),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; killswitch?: unknown };
      if (!res.ok) return null;
      const ks = normalizeKillswitch(body.killswitch);
      if (alive.current) setStatus((s) => (s ? { ...s, killswitch: ks } : s));
      void refresh();
      return ks;
    } catch {
      return null;
    }
  }, [refresh]);

  const patchScope = useCallback(async (
    path: "schedule" | "triggers", id: string, scope: ScopePayload | null,
  ): Promise<boolean> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/${path}/${id}/scope`, {
        method: "PATCH",
        headers: await authHeaders(),
        body: JSON.stringify({ scope }),
      });
      if (!res.ok) return false;
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean };
      return body.ok !== false;
    } catch {
      return false;
    }
  }, []);

  const setScheduleScope = useCallback(
    (id: string, scope: ScopePayload | null) => patchScope("schedule", id, scope),
    [patchScope],
  );
  const setTriggerScope = useCallback(
    (id: string, scope: ScopePayload | null) => patchScope("triggers", id, scope),
    [patchScope],
  );

  const seedFlagship = useCallback(async (): Promise<SeedFlagshipResult | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/schedule/seed-flagship`, {
        method: "POST", headers: await authHeaders(),
      });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const result: SeedFlagshipResult = {
        ok: body.ok !== false,
        created: Array.isArray(body.created)
          ? (body.created as Array<{ kind: string; id: string; name: string }>) : [],
        skipped: Array.isArray(body.skipped) ? (body.skipped as string[]).map(String) : [],
        note: typeof body.note === "string" ? body.note : undefined,
      };
      void refresh();
      return result;
    } catch {
      return null;
    }
  }, [refresh]);

  return {
    status, nightshift, loading, error, refresh,
    pauseAll, resumeAll, setScheduleScope, setTriggerScope, seedFlagship,
  };
}
