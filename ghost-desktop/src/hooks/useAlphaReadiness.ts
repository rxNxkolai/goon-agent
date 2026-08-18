/**
 * useAlphaReadiness — GETs /api/v3/doctor (PUBLIC, no auth) for a one-glance
 * internal-alpha readiness summary, and extracts the scheduler / skills /
 * web_search / openclaw_ws blocks from /api/v3/diagnostics.runtime.
 *
 * Honest by design: when an endpoint is offline/404 we surface that via `error`
 * and leave the slices null — we never fabricate a "ready" state.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";

export interface DoctorCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  detail?: string;
  fix?: string;
}

export interface DoctorReport {
  overall: "pass" | "warn" | "fail";
  ready_for_chat: boolean;
  summary: { pass: number; warn: number; fail: number; total: number };
  checks: DoctorCheck[];
}

export interface SchedulerStatus {
  count?: number;
  executor_running?: boolean;
  dry_run_only?: boolean;
}
export interface SkillsStatus {
  count?: number;
  builtin?: number;
  user?: number;
  read_only?: boolean;
}
export interface WebSearchStatus {
  enabled?: boolean;
  provider?: string;
  is_scraper?: boolean;
  last_ok?: boolean | null;
}
export interface OpenclawWsStatus {
  state?: string;
  has_operator_write?: boolean;
  keepalive?: boolean;
  reconnects?: number;
  connect_attempts?: number;
}

export interface UseAlphaReadinessReturn {
  doctor: DoctorReport | null;
  scheduler: SchedulerStatus | null;
  skills: SkillsStatus | null;
  webSearch: WebSearchStatus | null;
  openclawWs: OpenclawWsStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

async function safeGet<T>(path: string): Promise<T | null> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetch(`${BACKEND_BASE_URL}${path}`, { signal: ctrl.signal });
    clearTimeout(tid);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    clearTimeout(tid);
    return null;
  }
}

export function useAlphaReadiness(): UseAlphaReadinessReturn {
  const [doctor, setDoctor] = useState<DoctorReport | null>(null);
  const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null);
  const [skills, setSkills] = useState<SkillsStatus | null>(null);
  const [webSearch, setWebSearch] = useState<WebSearchStatus | null>(null);
  const [openclawWs, setOpenclawWs] = useState<OpenclawWsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [doc, diag] = await Promise.all([
      safeGet<DoctorReport>("/api/v3/doctor"),
      safeGet<{ runtime?: Record<string, unknown> }>("/api/v3/diagnostics"),
    ]);
    if (!alive.current) return;
    setDoctor(doc);
    const runtime = (diag?.runtime ?? {}) as Record<string, unknown>;
    setScheduler((runtime.scheduler as SchedulerStatus) ?? null);
    setSkills((runtime.skills as SkillsStatus) ?? null);
    setWebSearch((runtime.web_search as WebSearchStatus) ?? null);
    setOpenclawWs((runtime.openclaw_ws as OpenclawWsStatus) ?? null);
    if (!doc && !diag) setError("readiness endpoints unavailable");
    setLoading(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  return { doctor, scheduler, skills, webSearch, openclawWs, loading, error, refresh };
}
