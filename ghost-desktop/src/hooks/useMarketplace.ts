/**
 * useMarketplace - load the Agent Skills Marketplace (curated catalog + the
 * user's own local ~/.claude skills + plugins) and install catalog entries.
 *
 * Catalog: GET /api/v3/marketplace/catalog (curated, author credit + source).
 * Local:   GET /api/v3/marketplace/local   (the user's own skills + plugins).
 * Install: POST /api/v3/marketplace/install {id} for catalog skill/plugin kinds.
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { supabase } from "../supabase";

export type MarketplaceKind = "skill" | "plugin" | "mcp" | "tool";
export type MarketplaceSource = "catalog" | "local";

export interface MarketplaceItem {
  id: string;
  name: string;
  summary: string;
  description: string;
  author: string;
  author_url: string;
  repo_url: string;
  install_ref: string;
  kind: MarketplaceKind;
  category: string;
  tags: string[];
  license: string;
  verified: boolean;
  source?: MarketplaceSource;
  installed?: boolean;
  path?: string;
}

export interface InstallResult {
  ok: boolean;
  id: string;
  reason?: string;
  message?: string;
  kind?: string;
  name?: string;
  installed?: { name: string; type: string; risk: string }[];
  blocked?: { name: string; reasons: string[] }[];
  failed?: { name: string; reason: string }[];
  counts?: { installed: number; blocked: number; failed: number; discovered: number };
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const tok = data.session?.access_token;
    if (tok) h["Authorization"] = `Bearer ${tok}`;
  } catch {
    /* dev / signed-out */
  }
  return h;
}

export interface UseMarketplaceReturn {
  items: MarketplaceItem[];
  local: MarketplaceItem[];
  categories: string[];
  loading: boolean;
  error: string | null;
  installingId: string | null;
  results: Record<string, InstallResult>;
  reload: () => void;
  install: (item: MarketplaceItem) => Promise<InstallResult | null>;
}

export function useMarketplace(): UseMarketplaceReturn {
  const [items, setItems] = useState<MarketplaceItem[]>([]);
  const [local, setLocal] = useState<MarketplaceItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, InstallResult>>({});
  const alive = useRef(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const [catRes, locRes] = await Promise.allSettled([
        fetch(`${BACKEND_BASE_URL}/api/v3/marketplace/catalog`, { headers }),
        fetch(`${BACKEND_BASE_URL}/api/v3/marketplace/local`, { headers }),
      ]);
      if (!alive.current) return;
      if (catRes.status === "fulfilled" && catRes.value.ok) {
        const data = await catRes.value.json();
        setItems((Array.isArray(data.items) ? data.items : []).map((i: MarketplaceItem) => ({ ...i, source: "catalog" as const })));
        setCategories(Array.isArray(data.categories) ? data.categories : []);
      } else {
        setError("Could not reach the marketplace. Is Vance Core running?");
      }
      if (locRes.status === "fulfilled" && locRes.value.ok) {
        const data = await locRes.value.json();
        setLocal((Array.isArray(data.items) ? data.items : []).map((i: MarketplaceItem) => ({ ...i, source: "local" as const })));
      }
    } catch {
      if (alive.current) setError("Could not reach the marketplace. Is Vance Core running?");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  const install = useCallback(async (item: MarketplaceItem): Promise<InstallResult | null> => {
    setInstallingId(item.id);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/marketplace/install`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ id: item.id }),
      });
      const data: InstallResult = await res.json().catch(() => ({ ok: false, id: item.id, reason: "bad_response" }));
      if (alive.current) setResults((r) => ({ ...r, [item.id]: data }));
      return data;
    } catch {
      const fail: InstallResult = { ok: false, id: item.id, reason: "network_error" };
      if (alive.current) setResults((r) => ({ ...r, [item.id]: fail }));
      return fail;
    } finally {
      if (alive.current) setInstallingId(null);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, [reload]);

  return { items, local, categories, loading, error, installingId, results, reload, install };
}

export default useMarketplace;
