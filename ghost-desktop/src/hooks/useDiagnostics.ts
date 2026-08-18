/**
 * useDiagnostics — GETs /api/v3/diagnostics on mount with graceful degradation.
 *
 * The endpoint shape is intentionally loose; we expose the raw payload plus
 * convenient typed slices for the Trust Center. When the endpoint 404s or
 * the backend is offline we surface that honestly via `error` and `pending`
 * flags — we never fabricate data.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export interface PaymentPolicy {
  execution_enabled: boolean;
  reason?: string;
  future_modes?: string[];
}

export interface NativeFallback {
  product_routing?: boolean;
  reason?: string;
}

export interface OpenclawStatus {
  bridge_enabled?: boolean;
  provider?: string;
  model?: string;
  base_url?: string;
  last_check_ts?: string;
  ok?: boolean;
}

export interface ToolsSurface {
  tools?: Array<{ name: string; family?: string; risk?: string }>;
  count?: number;
}

export interface VanceModeStatus {
  active?: string;            // "simple" | "dev" | "your_own"
  valid?: boolean;           // false when VANCE_MODE was unrecognized (safe fallback)
  configured_raw?: string;
  description?: string;
  policy_summary?: string;   // e.g. "ollama → openrouter → openclaw → ..."
  available_modes?: string[];
}

export interface ModelProviderStatus {
  active_mode?: string;
  enabled_providers?: string[];
  planned_providers?: string[];
  policy?: { preference_order?: string[]; eco_first?: boolean; summary?: string };
}

export interface LocalRoutingStatus {
  eligible_intents?: string[];
  recent_local_ok?: number;
  ollama?: {
    enabled_flag?: boolean;
    reachable?: boolean;
    available?: boolean;
    model_count?: number;
    usable_models?: string[];
    t1_model?: string | null;
    fallback?: string;
  };
}

export interface OrchestratorStatus {
  enabled?: boolean;
  version?: string;
  parallel?: boolean;
  last_run_status?: string | null;
}

export type PrivacyLevel = "normal" | "private" | "highly_sensitive";

export interface PrivacyRoutingStatus {
  enabled?: boolean;
  active_mode?: string;
  default_level?: string;
  per_mode_defaults?: { simple?: string; dev?: string; your_own?: string };
  local_provider_available?: boolean;
  cloud_fallback_policy?: "block" | "approve";
  highly_sensitive_local_only?: boolean;
  recent?: {
    classified?: number;
    blocked?: number;
    routed_local?: number;
    cloud_fallback_approved?: number;
  };
  secrets_never_to_cloud?: boolean;
  secrets_exposed?: boolean;
}

export interface VoiceSafePolicy {
  allowed?: string[];
  blocked?: string[];
}

export interface VoiceGatewayStatus {
  enabled?: boolean;
  api_server_enabled?: boolean;
  auth_configured?: boolean;
  external_url_configured?: boolean;
  elevenlabs_ready?: boolean;
  ngrok_required?: boolean;
  phone_number_configured?: boolean;
  active_sessions?: number;
  sessions_with_approval?: number;
  tools_executed_via_voice?: boolean;
  voice_safe_policy?: VoiceSafePolicy;
  secrets_exposed?: boolean;
}

export interface DiagnosticsPayload {
  payment_policy?: PaymentPolicy;
  native_fallback?: NativeFallback;
  openclaw?: OpenclawStatus;
  tools_surface?: ToolsSurface;
  vance_mode?: VanceModeStatus;
  model_provider?: ModelProviderStatus;
  local_routing?: LocalRoutingStatus;
  orchestrator?: OrchestratorStatus;
  privacy_routing?: PrivacyRoutingStatus;
  voice_gateway?: VoiceGatewayStatus;
  spend_today_usd?: number;
  connected_accounts?: string[];
  [key: string]: unknown;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

async function safeGet<T>(path: string): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const headers = await authHeaders();
    const res = await fetch(`${BACKEND_BASE_URL}${path}`, { signal: ctrl.signal, headers });
    clearTimeout(tid);
    if (!res.ok) return { ok: false, status: res.status, error: `${res.status}` };
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch (e) {
    clearTimeout(tid);
    return { ok: false, status: 0, error: e instanceof Error ? e.message : "fetch-failed" };
  }
}

export interface UseDiagnosticsReturn {
  diagnostics: DiagnosticsPayload | null;
  openclaw: OpenclawStatus | null;
  toolsSurface: ToolsSurface | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useDiagnostics(): UseDiagnosticsReturn {
  const [diagnostics, setDiagnostics] = useState<DiagnosticsPayload | null>(null);
  const [openclaw, setOpenclaw] = useState<OpenclawStatus | null>(null);
  const [toolsSurface, setToolsSurface] = useState<ToolsSurface | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [diag, oc, ts] = await Promise.all([
      safeGet<DiagnosticsPayload>("/api/v3/diagnostics"),
      safeGet<OpenclawStatus>("/api/v3/openclaw/status"),
      safeGet<ToolsSurface>("/api/v3/openclaw/tools-surface"),
    ]);
    if (!aliveRef.current) return;
    if (diag.ok) {
      // The backend nests payment_policy / native_fallback under `runtime`
      // (see vance-core health.py). Hoist them to the top level so the Trust
      // Center reads real data instead of always showing "pending".
      const d = diag.data as DiagnosticsPayload & { runtime?: Record<string, unknown> };
      const runtime = (d.runtime ?? {}) as Record<string, unknown>;
      setDiagnostics({
        ...d,
        payment_policy: d.payment_policy ?? (runtime.payment_policy as PaymentPolicy | undefined),
        native_fallback: d.native_fallback ?? (runtime.native_fallback as NativeFallback | undefined),
        vance_mode: d.vance_mode ?? (runtime.vance_mode as VanceModeStatus | undefined),
        model_provider: d.model_provider ?? (runtime.model_provider as ModelProviderStatus | undefined),
        local_routing: d.local_routing ?? (runtime.local_routing as LocalRoutingStatus | undefined),
        orchestrator: d.orchestrator ?? (runtime.orchestrator as OrchestratorStatus | undefined),
        privacy_routing: d.privacy_routing ?? (runtime.privacy_routing as PrivacyRoutingStatus | undefined),
        voice_gateway: d.voice_gateway ?? (runtime.voice_gateway as VoiceGatewayStatus | undefined),
      });
    } else {
      setDiagnostics(null);
    }
    if (oc.ok) setOpenclaw(oc.data); else setOpenclaw(null);
    if (ts.ok) setToolsSurface(ts.data); else setToolsSurface(null);
    if (!diag.ok && !oc.ok && !ts.ok) setError("All diagnostics endpoints unavailable");
    setLoading(false);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void refresh();
    return () => { aliveRef.current = false; };
  }, [refresh]);

  return { diagnostics, openclaw, toolsSurface, loading, error, refresh };
}
