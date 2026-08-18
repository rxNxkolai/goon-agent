import { useState, useEffect, useCallback } from "react";
import { getTelemetrySummary, type TelemetrySummary } from "../services/backendTasks";
import { backendStatus } from "../lib/backendStatus";

const REFRESH_INTERVAL_MS = 60_000;

interface UseTelemetrySummaryResult {
  data: TelemetrySummary | null;
  loading: boolean;
  error: string | null;
}

export function useTelemetrySummary(sinceSeconds = 86400): UseTelemetrySummaryResult {
  const [data, setData] = useState<TelemetrySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetch = useCallback(async () => {
    // Skip while globally offline — telemetry is non-critical.
    if (backendStatus.getStatus() === "offline") {
      setLoading(false);
      return;
    }
    try {
      const summary = await getTelemetrySummary(sinceSeconds);
      setData(summary);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [sinceSeconds]);

  useEffect(() => {
    void fetch();
    const id = setInterval(() => void fetch(), REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [fetch]);

  return { data, loading, error };
}
