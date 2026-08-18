/**
 * useImport, the skill / asset import flow (T2).
 *
 * Importing points Vance at a folder on disk. The backend classifies what it
 * finds, scans it for risk, and registers it. The import is NEVER trusted on
 * sight: every registered item carries a risk verdict (CLEAN, WARN, REVIEW,
 * BLOCK) and the plain reasons behind it. A BLOCK item is registered for the
 * record but never enabled, and the UI says so honestly.
 *
 * Endpoints:
 *   POST   /api/v3/import            {path} -> classify + scan + register
 *   GET    /api/v3/import/registry          -> the registered items
 *   DELETE /api/v3/import/{id}              -> remove a registered item
 *
 * If the route is not wired on this build, the hook stays honest: it surfaces a
 * "not configured" state instead of inventing a registry.
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

/** Risk verdict the backend stamps on every scanned import. */
export type ImportVerdict = "CLEAN" | "WARN" | "REVIEW" | "BLOCK";

/** One registered import, as returned by the registry. */
export interface ImportItem {
  id: string;
  /** Display name (folder or detected skill name). */
  name: string;
  /** The path that was imported. */
  path: string;
  /** What the classifier decided this is, e.g. "skill" | "assets" | "unknown". */
  kind: string;
  /** Risk verdict from the scan. */
  verdict: ImportVerdict;
  /** Plain reasons behind the verdict, safe to show as-is. */
  reasons: string[];
  /** Whether this item is currently enabled. BLOCK items are never enabled. */
  enabled: boolean;
  /** When it was registered (epoch ms or ISO, backend-dependent). */
  created_at?: number | string;
}

/** Result of a single POST /import (the freshly scanned + registered item). */
export interface ImportScanResult {
  ok: boolean;
  item?: ImportItem;
  /** Honest reason when the import could not be registered. */
  detail?: string;
  /** "not_configured" when the route is missing on this build. */
  status?: string;
}

export interface UseImportReturn {
  registry: ImportItem[];
  loading: boolean;
  scanning: boolean;
  error: string | null;
  /** false when the backend route is not wired on this build. */
  available: boolean;
  refresh: () => Promise<void>;
  /** Point Vance at a path; classifies, scans, registers, then refreshes. */
  importPath: (path: string) => Promise<ImportScanResult>;
  /** Enable or disable a registered item. BLOCK items cannot be enabled. */
  setEnabled: (id: string, enabled: boolean) => Promise<boolean>;
  /** Remove a registered item from the registry. */
  remove: (id: string) => Promise<boolean>;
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

/** Normalize an unknown verdict string to our union, defaulting to REVIEW. */
function toVerdict(v: unknown): ImportVerdict {
  const s = String(v ?? "").toUpperCase();
  if (s === "CLEAN" || s === "WARN" || s === "REVIEW" || s === "BLOCK") return s;
  return "REVIEW";
}

/** Coerce a raw registry record into an ImportItem, tolerant of field drift. */
function toItem(raw: Record<string, unknown>): ImportItem {
  const reasons = Array.isArray(raw.reasons)
    ? (raw.reasons as unknown[]).map((r) => String(r)).filter(Boolean)
    : [];
  const verdict = toVerdict(raw.verdict ?? raw.risk ?? raw.risk_verdict);
  return {
    id: String(raw.id ?? raw.import_id ?? raw.path ?? ""),
    name: String(raw.name ?? raw.title ?? raw.path ?? "Imported item"),
    path: String(raw.path ?? ""),
    kind: String(raw.kind ?? raw.type ?? raw.classification ?? "unknown"),
    verdict,
    reasons,
    // BLOCK items are never enabled, regardless of what the backend echoes.
    enabled: verdict === "BLOCK" ? false : Boolean(raw.enabled),
    created_at: (raw.created_at as number | string | undefined) ?? undefined,
  };
}

export function useImport(): UseImportReturn {
  const [registry, setRegistry] = useState<ImportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/import/registry`, {
        headers: await authHeaders(),
      });
      if (!alive.current) return;
      if (res.status === 404) {
        // Route not wired yet. Stay honest, do not fabricate a registry.
        setRegistry([]);
        setAvailable(false);
        return;
      }
      if (!res.ok) {
        setError(friendlyError(res.status, "import"));
        return;
      }
      setAvailable(true);
      const data = (await res.json()) as
        { registry?: unknown[]; items?: unknown[] } & Record<string, unknown>;
      const list = (Array.isArray(data.registry) ? data.registry
        : Array.isArray(data.items) ? data.items
        : []) as Record<string, unknown>[];
      setRegistry(list.map(toItem));
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "import"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => { alive.current = false; };
  }, [refresh]);

  const importPath = useCallback(async (path: string): Promise<ImportScanResult> => {
    const trimmed = path.trim();
    if (!trimmed) return { ok: false, detail: "Choose a folder first." };
    setScanning(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/import`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ path: trimmed }),
      });
      if (res.status === 404) {
        if (alive.current) setAvailable(false);
        return { ok: false, status: "not_configured", detail: "Importing is not available on this build." };
      }
      const data = (await res.json().catch(() => ({}))) as
        { ok?: boolean; item?: Record<string, unknown>; detail?: string; error?: string } & Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        const detail = data.detail ?? data.error ?? friendlyError(res.status, "import");
        if (alive.current) setError(detail);
        return { ok: false, detail };
      }
      // Some builds return the item under `item`, others flat. Accept both.
      const rawItem = (data.item ?? data) as Record<string, unknown>;
      const item = rawItem && (rawItem.id || rawItem.path) ? toItem(rawItem) : undefined;
      await refresh();
      return { ok: true, item };
    } catch (e) {
      const detail = friendlyError(e, "import");
      if (alive.current) setError(detail);
      return { ok: false, detail };
    } finally {
      if (alive.current) setScanning(false);
    }
  }, [refresh]);

  const setEnabled = useCallback(async (id: string, enabled: boolean): Promise<boolean> => {
    // Optimistic: flip locally, then PATCH. The registry refresh reconciles.
    setRegistry((prev) => prev.map((it) =>
      it.id === id && it.verdict !== "BLOCK" ? { ...it, enabled } : it,
    ));
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/import/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: await authHeaders(),
        body: JSON.stringify({ enabled }),
      });
      // PATCH may not be wired; treat 404/405 as "local-only" without erroring loudly.
      if (res.status === 404 || res.status === 405) return true;
      if (!res.ok) {
        await refresh();
        return false;
      }
      await refresh();
      return true;
    } catch {
      await refresh();
      return false;
    }
  }, [refresh]);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/import/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: await authHeaders(),
      });
      if (!res.ok && res.status !== 404) {
        if (alive.current) setError(friendlyError(res.status, "import"));
        return false;
      }
      setRegistry((prev) => prev.filter((it) => it.id !== id));
      return true;
    } catch (e) {
      if (alive.current) setError(friendlyError(e, "import"));
      return false;
    }
  }, []);

  return { registry, loading, scanning, error, available, refresh, importPath, setEnabled, remove };
}
