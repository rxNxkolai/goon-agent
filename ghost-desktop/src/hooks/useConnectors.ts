/**
 * useConnectors, the optional connector list (the fast-path), plus the honest
 * connectorless truth.
 *
 * Connectors are NEVER required. Vance can already drive Gmail, Calendar, and
 * Classroom directly through the browser (browser-use) with no connector at all.
 * A connector is just a faster, cleaner path for the same work.
 *
 * This hook fetches GET /connect for a live provider list when the backend
 * exposes one. When that endpoint is not present on the current build, it falls
 * back to a static, honest list: Slack and Notion are marked configured:false
 * (available soon, non-functional), and the connectorless note is always true
 * regardless of what the backend returns.
 *
 * No fabricated state. If the list cannot be loaded we say so plainly and still
 * surface the connectorless truth, because that path does not depend on any
 * connector being configured.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { friendlyError } from "../lib/errorCopy";

export interface ConnectorInfo {
  /** stable id, e.g. "slack" | "notion" | "google" */
  id: string;
  /** display name, e.g. "Slack" */
  name: string;
  /** true only when this build actually has the connector wired and credentialed */
  configured: boolean;
  /** true when the user has an active connection through this connector */
  connected?: boolean;
  /** short, honest blurb about the connector's status */
  note?: string;
}

export interface ConnectResponse {
  connectors?: ConnectorInfo[];
  /** the backend's connectorless note, if it sends one */
  connectorless_note?: string | null;
}

export interface UseConnectorsReturn {
  connectors: ConnectorInfo[];
  /** the honest connectorless truth: connectors are optional, not required */
  connectorlessNote: string;
  loading: boolean;
  /** non-null when the live list could not be loaded; the fallback list is shown */
  error: string | null;
  /** true when the list is the static fallback rather than a live /connect response */
  usingFallback: boolean;
  refresh: () => Promise<void>;
}

const CONNECTORLESS_NOTE =
  "Vance can operate Gmail, Calendar, and Classroom directly through the browser, with no connector required. " +
  "Connectors are just a faster, cleaner path for the same work.";

// Honest fallback for builds that do not expose GET /connect. Slack and Notion
// are configured:false on purpose: they are available soon, not functional yet.
const FALLBACK_CONNECTORS: ConnectorInfo[] = [
  { id: "slack", name: "Slack", configured: false, connected: false, note: "Available soon." },
  { id: "notion", name: "Notion", configured: false, connected: false, note: "Available soon." },
];

export function useConnectors(
  session: Session | null,
  getAuthHeaders: () => Record<string, string>,
): UseConnectorsReturn {
  const [connectors, setConnectors] = useState<ConnectorInfo[]>(FALLBACK_CONNECTORS);
  const [connectorlessNote, setConnectorlessNote] = useState<string>(CONNECTORLESS_NOTE);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [usingFallback, setUsingFallback] = useState<boolean>(true);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/connect`, {
        method: "GET",
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        // No live provider list on this build. Keep the honest fallback.
        throw new Error(`provider list unavailable (${res.status})`);
      }
      const data = (await res.json()) as ConnectResponse;
      if (!alive.current) return;
      const list = Array.isArray(data.connectors) ? data.connectors : [];
      if (list.length > 0) {
        setConnectors(list);
        setUsingFallback(false);
      } else {
        setConnectors(FALLBACK_CONNECTORS);
        setUsingFallback(true);
      }
      if (typeof data.connectorless_note === "string" && data.connectorless_note.length > 0) {
        setConnectorlessNote(data.connectorless_note);
      } else {
        setConnectorlessNote(CONNECTORLESS_NOTE);
      }
    } catch (e) {
      if (!alive.current) return;
      // Stay honest: surface that the live list is unavailable, keep the
      // fallback, and keep the connectorless truth which needs no connector.
      setConnectors(FALLBACK_CONNECTORS);
      setUsingFallback(true);
      setConnectorlessNote(CONNECTORLESS_NOTE);
      setError(friendlyError(e, "connectors"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    alive.current = true;
    if (!session) {
      // Not signed in: show the fallback list and the connectorless truth.
      setConnectors(FALLBACK_CONNECTORS);
      setUsingFallback(true);
      setConnectorlessNote(CONNECTORLESS_NOTE);
      setLoading(false);
      return () => { alive.current = false; };
    }
    void refresh();
    return () => { alive.current = false; };
  }, [session, refresh]);

  return { connectors, connectorlessNote, loading, error, usingFallback, refresh };
}
