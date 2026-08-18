/**
 * useMemoryInbox — lists proposed memory writes awaiting user disposition.
 *
 * The endpoint `/api/v3/memory/pending` is not yet shipped. We attempt it
 * and gracefully degrade: 404 → `pendingEndpoint=true` and an empty list.
 * No fake data is fabricated.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";
import { supabase } from "../supabase";

export type MemoryStatus = "pending" | "approved" | "rejected" | "expired";

export interface MemoryItem {
  id: string;
  summary: string;
  source: string;
  proposedAt: string;
  status: MemoryStatus;
  scope: string;
  // Source linkage (from the backend `source` block) — honest provenance.
  taskId?: string | null;
  receiptAvailable?: boolean;
  receiptEndpoint?: string | null;
  origin?: string;
}

interface RawMemoryItem {
  id: string;
  content?: string; summary?: string;
  kind?: string; scope?: string;
  status?: MemoryStatus;
  created_at?: number; proposedAt?: string;
  source?: { known?: boolean; origin?: string; task_id?: string | null;
             receipt_id?: string | null; receipt_available?: boolean;
             receipt_endpoint?: string | null } | string;
}

function normalize(raw: RawMemoryItem): MemoryItem {
  const src = typeof raw.source === "object" && raw.source ? raw.source : null;
  const created = typeof raw.created_at === "number"
    ? new Date(raw.created_at * 1000).toISOString()
    : raw.proposedAt ?? new Date().toISOString();
  return {
    id: raw.id,
    summary: raw.content ?? raw.summary ?? "",
    source: src?.origin ?? (typeof raw.source === "string" ? raw.source : "unknown"),
    proposedAt: created,
    status: raw.status ?? "pending",
    scope: raw.kind ?? raw.scope ?? "fact",
    taskId: src?.task_id ?? null,
    receiptAvailable: src?.receipt_available ?? false,
    receiptEndpoint: src?.receipt_endpoint ?? null,
    origin: src?.origin ?? "unknown",
  };
}

export type MemoryAction = "keep" | "edit" | "forget" | "expire";

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token)
      return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return { "Content-Type": "application/json" };
}

export interface UseMemoryInboxReturn {
  items: MemoryItem[];
  loading: boolean;
  pendingEndpoint: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  act: (id: string, action: MemoryAction, edits?: { summary?: string }) =>
    Promise<{ kind: "delivered" } | { kind: "scaffolded"; reason: string }>;
}

export function useMemoryInbox(): UseMemoryInboxReturn {
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingEndpoint, setPendingEndpoint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 6_000);
    try {
      const headers = await authHeaders();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/memory/pending`, {
        signal: ctrl.signal, headers,
      });
      clearTimeout(tid);
      if (!aliveRef.current) return;
      if (res.status === 404) {
        setPendingEndpoint(true);
        setItems([]);
      } else if (!res.ok) {
        setError(friendlyError(res.status, "memory"));
        setItems([]);
      } else {
        const data = (await res.json()) as { items?: RawMemoryItem[] } | RawMemoryItem[];
        const list = Array.isArray(data) ? data : data.items ?? [];
        setItems(list.map(normalize));
        setPendingEndpoint(false);
      }
    } catch (e) {
      clearTimeout(tid);
      if (!aliveRef.current) return;
      setError(friendlyError(e, "memory"));
      setItems([]);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  const act = useCallback(
    async (id: string, action: MemoryAction, edits?: { summary?: string }) => {
      const headers = await authHeaders();
      try {
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/v3/memory/${encodeURIComponent(id)}/decide`,
          { method: "POST", headers, body: JSON.stringify({ action, edits }) },
        );
        if (res.status === 404 || res.status === 405) {
          return { kind: "scaffolded" as const, reason: `endpoint ${res.status}` };
        }
        if (!res.ok) return { kind: "scaffolded" as const, reason: `act-${res.status}` };
        // Optimistic local update.
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status:
                    action === "keep"
                      ? "approved"
                      : action === "forget"
                        ? "rejected"
                        : action === "expire"
                          ? "expired"
                          : it.status,
                  summary: edits?.summary ?? it.summary,
                }
              : it,
          ),
        );
        return { kind: "delivered" as const };
      } catch (e) {
        return { kind: "scaffolded" as const, reason: e instanceof Error ? e.message : "act-error" };
      }
    },
    [],
  );

  useEffect(() => {
    aliveRef.current = true;
    void refresh();
    return () => { aliveRef.current = false; };
  }, [refresh]);

  return { items, loading, pendingEndpoint, error, refresh, act };
}
