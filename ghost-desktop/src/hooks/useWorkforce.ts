/**
 * useWorkforce, Vance spinning up a team of sub-agents from one objective.
 *
 * Planning is deterministic and FREE: the backend decomposes an objective into
 * roles without calling any model, so the same objective always yields the same
 * plan. RUNNING a role needs a funded model or a live OpenClaw runtime; until
 * then roles stay honestly "planned" or "needs_model".
 *
 * Execution is USER-INITIATED: run(teamId) hits POST /workforce/{id}/run, which
 * runs each role against the configured model and records the real text the
 * model produced into role.output, plus any real file artifacts into
 * team.deliverables. When no model is reachable the backend returns ran=false
 * with an honest reason and roles stay needs_model. No fake success, ever.
 *
 * Safety posture mirrors the scheduler: no payment, no real sends, no
 * messaging. Risky actions defer to approval.
 *
 * Endpoints: GET /api/v3/workforce, /workforce/status, POST /workforce,
 * GET /workforce/{id}, POST /workforce/{id}/run, GET /workforce/{id}/output,
 * POST /workforce/{id}/cancel.
 *
 * If the backend route is not wired yet, the hook stays honest: it surfaces a
 * "not configured" status instead of inventing teams.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export type RoleStatus = "planned" | "needs_model" | "running" | "done" | "blocked";
export type TeamStatus = "planned" | "needs_model" | "running" | "done" | "cancelled";

export interface TeamRole {
  role: string;
  goal: string;
  agent_id: string | null;
  status: RoleStatus;
  // Real text a model produced for this role. Empty until a model actually
  // runs it. Never populated by a fake, so an empty string is honest.
  output?: string;
}

// A real file artifact the executor wrote to the sandboxed workspace dir.
// content is the genuine file text, returned by GET /workforce/{id}/output.
export interface Deliverable {
  name: string;
  path: string;
  bytes: number;
  content?: string;
}

export interface Team {
  id: string;
  objective: string;
  roles: TeamRole[];
  status: TeamStatus;
  created_at: number;
  note: string;
  // Real file artifacts produced by execution. Empty until a run genuinely
  // wrote a file to the workspace.
  deliverables?: Deliverable[];
}

// Honest result of a user-initiated run. ran=false with a reason when no model
// was reachable (no BYOK key and local Ollama unreachable), so the UI can tell
// the user why nothing executed instead of implying success.
export interface RunResult {
  ok: boolean;
  team: Team | null;
  ran: boolean;
  reason?: string;   // e.g. "needs_model", "no_model_available"
  model?: string;    // which model genuinely produced the output, when it ran
}

// Output payload: per-role text plus the file deliverables with their content.
export interface OutputResult {
  ok: boolean;
  model?: string;
  roles: { role: string; output: string }[];
  deliverables: Deliverable[];
}

export interface WorkforceStatus {
  ok: boolean;
  count: number;
  runtime_available: boolean;
  deterministic_planning: boolean;
  sandbox: string[];
  store?: string;
  load_error?: string | null;
  available: boolean;      // false when the backend route is not wired yet
  reason?: string;         // e.g. "not_configured"
}

export interface UseWorkforceReturn {
  teams: Team[];
  status: WorkforceStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  create: (objective: string) => Promise<Team | null>;
  get: (id: string) => Promise<Team | null>;
  // User-initiated execution. Resolves with an honest RunResult. While the team
  // reports running the hook polls GET /workforce/{id} every ~2s so role chips
  // live-update from planned/needs_model -> running -> done.
  run: (id: string) => Promise<RunResult>;
  // Fetch real per-role text + file deliverables (with content) for a finished
  // run. Returns null on transport failure; never fabricates output.
  getOutput: (id: string) => Promise<OutputResult | null>;
  cancel: (id: string) => Promise<void>;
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

export function useWorkforce(): UseWorkforceReturn {
  const [teams, setTeams] = useState<Team[]>([]);
  const [status, setStatus] = useState<WorkforceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  // Track in-flight poll loops by team id so we never double-poll a team and so
  // an unmount stops every loop cleanly.
  const polling = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [listRes, statusRes] = await Promise.all([
        fetch(`${BACKEND_BASE_URL}/api/v3/workforce`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/workforce/status`, { headers }),
      ]);
      if (!alive.current) return;
      if (listRes.status === 404 || statusRes.status === 404) {
        // Route not wired yet, stay honest, do not fabricate teams.
        setTeams([]);
        setStatus({
          ok: false, count: 0, runtime_available: false,
          deterministic_planning: true, sandbox: [],
          available: false, reason: "not_configured",
        });
        return;
      }
      const list = (await listRes.json()) as { teams?: Team[] };
      const st = (await statusRes.json()) as Partial<WorkforceStatus>;
      setTeams(list.teams ?? []);
      setStatus({
        ok: st.ok ?? true,
        count: st.count ?? 0,
        runtime_available: st.runtime_available ?? false,
        deterministic_planning: st.deterministic_planning ?? true,
        sandbox: st.sandbox ?? [],
        store: st.store,
        load_error: st.load_error,
        available: true,
        reason: st.reason,
      });
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "workforce"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const create = useCallback(async (objective: string): Promise<Team | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/workforce`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ objective }),
      });
      const body = (await res.json()) as { team?: Team };
      await refresh();
      return body.team ?? null;
    } catch {
      return null;
    }
  }, [refresh]);

  const get = useCallback(async (id: string): Promise<Team | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/workforce/${id}`, {
        headers: await authHeaders(),
      });
      const body = (await res.json()) as { team?: Team };
      return body.team ?? null;
    } catch {
      return null;
    }
  }, []);

  // Merge one fresh team into the list in place so a poll tick updates only the
  // running team's chips without disturbing the rest.
  const mergeTeam = useCallback((team: Team) => {
    if (!alive.current) return;
    setTeams((prev) => {
      const i = prev.findIndex((t) => t.id === team.id);
      if (i === -1) return [team, ...prev];
      const next = prev.slice();
      next[i] = team;
      return next;
    });
  }, []);

  // Poll one team every ~2s while it reports running, merging each tick so the
  // role chips flip planned/needs_model -> running -> done live. Stops on
  // terminal status, unmount, or transport error.
  const pollTeam = useCallback((id: string) => {
    if (polling.current.has(id)) return;
    polling.current.add(id);
    const tick = async () => {
      if (!alive.current) { polling.current.delete(id); return; }
      const fresh = await get(id);
      if (!alive.current) { polling.current.delete(id); return; }
      if (!fresh) { polling.current.delete(id); return; }
      mergeTeam(fresh);
      if (fresh.status === "running") {
        window.setTimeout(() => void tick(), 2000);
      } else {
        polling.current.delete(id);
      }
    };
    window.setTimeout(() => void tick(), 2000);
  }, [get, mergeTeam]);

  const run = useCallback(async (id: string): Promise<RunResult> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/workforce/${id}/run`, {
        method: "POST", headers: await authHeaders(),
      });
      const body = (await res.json()) as Partial<RunResult>;
      if (body.team) mergeTeam(body.team);
      // If the backend kicked off async work, keep chips live until terminal.
      if (body.team?.status === "running") pollTeam(id);
      else await refresh();
      return {
        ok: body.ok ?? res.ok,
        team: body.team ?? null,
        ran: body.ran ?? false,
        reason: body.reason,
        model: body.model,
      };
    } catch (e) {
      return { ok: false, team: null, ran: false, reason: friendlyError(e, "workforce") };
    }
  }, [refresh, mergeTeam, pollTeam]);

  const getOutput = useCallback(async (id: string): Promise<OutputResult | null> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/workforce/${id}/output`, {
        headers: await authHeaders(),
      });
      if (res.status === 404) return null;
      const body = (await res.json()) as Partial<OutputResult>;
      return {
        ok: body.ok ?? true,
        model: body.model,
        roles: body.roles ?? [],
        deliverables: body.deliverables ?? [],
      };
    } catch {
      return null;
    }
  }, []);

  const cancel = useCallback(async (id: string) => {
    await fetch(`${BACKEND_BASE_URL}/api/v3/workforce/${id}/cancel`, {
      method: "POST", headers: await authHeaders(),
    });
    await refresh();
  }, [refresh]);

  return { teams, status, loading, error, refresh, create, get, run, getOutput, cancel };
}
