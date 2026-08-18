/**
 * useVoiceStatus: GETs /api/v3/voice/status on mount with graceful degradation.
 *
 * Surfaces the active voice (STT/TTS) provider and, when Voicebox is the active
 * provider, its live reachability plus an honest setup hint. When the endpoint
 * 404s or the backend is offline we surface that via `error` / `loading` and
 * never fabricate a "connected" state.
 *
 * Mirrors the fetch + auth + timeout pattern used by useDiagnostics so it holds
 * up against a throttled/offline backend.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export type VoiceProvider = "local" | "voicebox";

export interface VoiceboxStatus {
  provider?: "voicebox";
  active?: boolean;
  url?: string;
  reachable?: boolean;
  setup_hint?: string;
}

export interface VoiceStatus {
  stt_ready?: boolean;
  tts_ready?: boolean;
  provider?: VoiceProvider;
  voicebox?: VoiceboxStatus;
  voicebox_url?: string;
  voicebox_reachable?: boolean;
  setup_hint?: string;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {
    /* anon */
  }
  return {};
}

export interface UseVoiceStatusReturn {
  status: VoiceStatus | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useVoiceStatus(): UseVoiceStatusReturn {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const headers = await authHeaders();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/voice/status`, {
        signal: ctrl.signal,
        headers,
      });
      clearTimeout(tid);
      if (!aliveRef.current) return;
      if (!res.ok) {
        setStatus(null);
        setError(`${res.status}`);
      } else {
        setStatus((await res.json()) as VoiceStatus);
      }
    } catch (e) {
      clearTimeout(tid);
      if (!aliveRef.current) return;
      setStatus(null);
      setError(e instanceof Error ? e.message : "fetch-failed");
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void refresh();
    return () => {
      aliveRef.current = false;
    };
  }, [refresh]);

  return { status, loading, error, refresh };
}
