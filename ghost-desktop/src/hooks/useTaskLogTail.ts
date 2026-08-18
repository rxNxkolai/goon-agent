/**
 * useTaskLogTail — the live mono log behind an expanded running row
 * (brief Phase 4). Real sources only:
 *   1. backfill: GET /api/v3/tasks/{id}/logs (the task's stored log lines)
 *   2. live: the per-task SSE at /api/v3/tasks/{id}/stream, whose `log`
 *      frames are appended as they arrive and whose `complete` frame ends
 *      the stream with the backend's own terminal status.
 *
 * Heartbeat keepalives are filtered (engineLogic.isTailNoise); nothing is
 * synthesized beyond the terminal "run …" marker, which quotes the status
 * the `complete` frame reported. A dropped stream surfaces as an error
 * string — the tail never pretends to be live when it is not.
 */
import { useEffect, useState } from "react";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { pushTailLines, type TailLine } from "../components/engine/engineLogic";
import { supabase } from "../supabase";

export interface UseTaskLogTailResult {
  lines: TailLine[];
  /** true while the SSE connection is open. */
  live: boolean;
  error: string | null;
}

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

function toTailLine(raw: unknown): TailLine | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const message = typeof r.message === "string" ? r.message : "";
  const ts = typeof r.ts === "number" && Number.isFinite(r.ts) ? r.ts : Date.now() / 1000;
  const level = typeof r.level === "string" ? r.level : "info";
  return { ts, level, message };
}

export function useTaskLogTail(taskId: string | null, enabled: boolean): UseTaskLogTailResult {
  const [lines, setLines] = useState<TailLine[]>([]);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!taskId || !enabled) {
      setLines([]);
      setLive(false);
      setError(null);
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;
    const ctrl = new AbortController();

    const start = async () => {
      // 1. Backfill from the stored task log.
      try {
        const headers = await authHeaders();
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(taskId)}/logs?limit=200`,
          { headers, signal: ctrl.signal },
        );
        if (!cancelled && res.ok) {
          const body = (await res.json()) as { logs?: unknown[] };
          const mapped = (body.logs ?? [])
            .map(toTailLine)
            .filter((l): l is TailLine => l !== null);
          setLines(pushTailLines([], mapped));
        } else if (!cancelled && !res.ok) {
          setError(res.status === 404 ? "no log for this task" : `http-${res.status}`);
        }
      } catch (e) {
        if (!cancelled && !(e instanceof DOMException && e.name === "AbortError")) {
          setError("log fetch failed");
        }
      }
      if (cancelled) return;

      // 2. Follow the live stream.
      es = new EventSource(
        `${BACKEND_BASE_URL}/api/v3/tasks/${encodeURIComponent(taskId)}/stream`,
      );
      es.onopen = () => { if (!cancelled) { setLive(true); setError(null); } };
      es.addEventListener("log", (ev) => {
        if (cancelled) return;
        try {
          const line = toTailLine(JSON.parse((ev as MessageEvent).data));
          if (line) setLines((prev) => pushTailLines(prev, [line]));
        } catch { /* malformed frame: skip */ }
      });
      es.addEventListener("complete", (ev) => {
        if (cancelled) return;
        let status = "finished";
        try {
          const d = JSON.parse((ev as MessageEvent).data) as { status?: string };
          if (typeof d.status === "string" && d.status) status = d.status;
        } catch { /* keep fallback */ }
        setLines((prev) => pushTailLines(prev, [{ ts: Date.now() / 1000, level: "info", message: `run ${status}` }]));
        setLive(false);
        es?.close();
      });
      es.onerror = () => {
        if (cancelled) return;
        if (es && es.readyState === EventSource.CLOSED) {
          setLive(false);
          setError("stream disconnected");
        }
      };
    };

    void start();

    return () => {
      cancelled = true;
      ctrl.abort();
      if (es) es.close();
      setLive(false);
    };
  }, [taskId, enabled]);

  return { lines, live, error };
}
