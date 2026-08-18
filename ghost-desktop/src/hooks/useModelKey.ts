/**
 * useModelKey — Bring Your Own Key (BYOK) for the model provider.
 *
 * This is what unlocks real, non-local tasks: a tester pastes their own
 * provider key, the backend persists it to the machine's .env and applies it
 * to the OpenClaw gateway. The key is sent straight to the backend and is
 * NEVER stored in localStorage or held in React state beyond the submit.
 *
 * Status responses are masked: only {configured, provider, base_url, model,
 * last4}. The full key value is never echoed back to the client.
 *
 * Endpoints (all require_principal, backend is localhost-bound):
 *   GET    /api/v3/settings                 → masked status
 *   POST   /api/v3/settings/model-key       → set the key (+ provider/base_url/model)
 *   DELETE /api/v3/settings/model-key       → clear the key
 *   POST   /api/v3/settings/model-key/test  → real cheap probe of the saved key
 *   PUT    /api/v3/settings                  → persist non-secret prefs (provider/model/base_url)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/** UI-facing provider value. "openrouter" is a friendly label for the backend's
 *  "openai_compatible" provider; setKey() translates it before sending. */
export type KeyProvider = "openai" | "anthropic" | "openrouter";

/** Backend Provider literal (app/schemas/settings.py). */
type WireProvider = "openai" | "anthropic" | "openai_compatible";

function toWireProvider(p: KeyProvider): WireProvider {
  return p === "openrouter" ? "openai_compatible" : p;
}

function fromWireProvider(p: string | null | undefined): KeyProvider | null {
  if (p === "openai_compatible") return "openrouter";
  if (p === "openai" || p === "anthropic") return p;
  return null;
}

/** Masked, secret-free status of the persisted model key. */
export interface ModelKeyStatus {
  configured: boolean;
  provider: KeyProvider | null;
  base_url: string | null;
  model: string | null;
  last4: string | null;
  /** True when a save landed but the gateway has not respawned with it yet. */
  restart_needed?: boolean;
}

/** Result of a real "test connection" probe — honest ok/fail + reason. */
export interface ModelKeyTestResult {
  ok: boolean;
  /** Human-readable reason. On failure this is the redacted error. */
  reason: string;
  provider?: KeyProvider | null;
  model?: string | null;
}

/** Payload sent on save. `api_key` is the only secret and is never persisted client-side. */
export interface ModelKeySetInput {
  provider: KeyProvider;
  api_key: string;
  base_url?: string;
  model?: string;
}

/** Wire body for the model-key POST (matches SetModelKeyRequest). */
interface ModelKeyWireBody {
  provider: WireProvider;
  api_key: string;
  base_url?: string;
  model?: string;
}

/** Non-secret preference write (no key). */
export interface ModelKeyPrefsInput {
  provider?: KeyProvider;
  base_url?: string;
  model?: string;
}

export interface UseModelKeyReturn {
  status: ModelKeyStatus | null;
  loading: boolean;
  error: string | null;
  saving: boolean;
  testing: boolean;
  refresh: () => Promise<void>;
  setKey: (input: ModelKeySetInput) => Promise<{ ok: boolean; restart_needed: boolean; detail: string }>;
  deleteKey: () => Promise<boolean>;
  testKey: () => Promise<ModelKeyTestResult>;
  savePrefs: (input: ModelKeyPrefsInput) => Promise<boolean>;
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

export function useModelKey(): UseModelKeyReturn {
  const [status, setStatus] = useState<ModelKeyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/settings`, {
        headers: await authHeaders(),
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (!alive.current) return;
      if (!res.ok) { setError(friendlyError(res.status, "settings")); setStatus(null); return; }
      const body = (await res.json()) as
        { model_key?: Record<string, unknown> } & Record<string, unknown>;
      // Accept either {model_key: {...}} or a flat status object.
      const mk = (body.model_key ?? body) as Record<string, unknown>;
      setStatus({
        configured: Boolean(mk.configured),
        provider: fromWireProvider(mk.provider as string | null | undefined),
        base_url: (mk.base_url as string | null) ?? null,
        model: (mk.model as string | null) ?? null,
        last4: (mk.last4 as string | null) ?? null,
        restart_needed: Boolean(mk.restart_needed),
      });
    } catch (e) {
      clearTimeout(tid);
      if (alive.current) { setError(friendlyError(e, "settings")); setStatus(null); }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const setKey = useCallback(async (input: ModelKeySetInput) => {
    setSaving(true);
    setError(null);
    try {
      const body: ModelKeyWireBody = {
        provider: toWireProvider(input.provider),
        api_key: input.api_key,
      };
      if (input.base_url && input.base_url.trim()) body.base_url = input.base_url.trim();
      if (input.model && input.model.trim()) body.model = input.model.trim();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/settings/model-key`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean; applied?: boolean; note?: string; detail?: string; error?: string;
      };
      if (!res.ok || data.ok === false) {
        // Prefer the backend's human reason when it sends one; otherwise map the
        // status code to friendly, actionable copy instead of a bare "http-NNN".
        const detail = data.detail ?? data.error ?? friendlyError(res.status, "settings");
        if (alive.current) setError(detail);
        return { ok: false, restart_needed: false, detail };
      }
      await refresh();
      // Backend sends `applied`: true = gateway respawned with the key,
      // false = saved but the supervisor could not restart (needs manual
      // restart). Surface the restart-needed warning honestly.
      const applied = Boolean(data.applied);
      return {
        ok: true,
        restart_needed: !applied,
        detail: applied
          ? "Saved and applied. Your key is live."
          : (data.note?.trim() || "Saved. Restart OpenClaw to apply your key."),
      };
    } catch (e) {
      const detail = friendlyError(e, "settings");
      if (alive.current) setError(detail);
      return { ok: false, restart_needed: false, detail };
    } finally {
      if (alive.current) setSaving(false);
    }
  }, [refresh]);

  const deleteKey = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/settings/model-key`, {
        method: "DELETE",
        headers: await authHeaders(),
      });
      if (!res.ok) {
        if (alive.current) setError(friendlyError(res.status, "settings"));
        return false;
      }
      await refresh();
      return true;
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "settings"));
      return false;
    } finally {
      if (alive.current) setSaving(false);
    }
  }, [refresh]);

  const testKey = useCallback(async (): Promise<ModelKeyTestResult> => {
    setTesting(true);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/settings/model-key/test`, {
        method: "POST",
        headers: await authHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as
        { ok?: boolean; reason?: string; provider?: string; model?: string; detail?: string; error?: string };
      if (typeof data.ok === "boolean") {
        return {
          ok: data.ok,
          reason: data.reason ?? data.detail ?? data.error ?? (data.ok ? "Connected." : "Connection failed."),
          provider: fromWireProvider(data.provider),
          model: data.model ?? null,
        };
      }
      return { ok: false, reason: data.detail ?? data.error ?? friendlyError(res.status, "settings") };
    } catch (e) {
      return { ok: false, reason: friendlyError(e, "settings") };
    } finally {
      if (alive.current) setTesting(false);
    }
  }, []);

  const savePrefs = useCallback(async (input: ModelKeyPrefsInput) => {
    try {
      const wire: { provider?: WireProvider; base_url?: string; model?: string } = {};
      if (input.provider) wire.provider = toWireProvider(input.provider);
      if (input.base_url !== undefined) wire.base_url = input.base_url;
      if (input.model !== undefined) wire.model = input.model;
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/settings`, {
        method: "PUT",
        headers: await authHeaders(),
        body: JSON.stringify(wire),
      });
      if (!res.ok) return false;
      await refresh();
      return true;
    } catch {
      return false;
    }
  }, [refresh]);

  return { status, loading, error, saving, testing, refresh, setKey, deleteKey, testKey, savePrefs };
}
