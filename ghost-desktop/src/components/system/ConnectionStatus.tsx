/**
 * ConnectionStatus — global reconnect bar.
 *
 * Subscribes to the shared backendStatus circuit breaker. When the local Vance
 * backend drops, instead of the app silently going dead the user sees a slim
 * pill ("Reconnecting to Vance...") with a quiet pulse. The breaker's own probe
 * flips status back to "online" within ~15s without the user doing anything, so
 * the pill disappears on its own once the backend returns.
 *
 * "Retry now" fires an immediate health check so a user who just restarted the
 * backend does not have to wait for the next scheduled probe. On success it
 * reports into the shared breaker, which resumes every poller at once.
 *
 * Only shown for the "offline" state. "unknown" (first boot, before the first
 * probe resolves) and "degraded" deliberately render nothing, so the bar never
 * flashes on a normal startup.
 */
import { useRef, useState } from "react";
import { backendStatus, useBackendStatus } from "../../lib/backendStatus";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";

export function ConnectionStatus() {
  const status = useBackendStatus();
  const [checking, setChecking] = useState(false);
  const inFlight = useRef(false);

  const retryNow = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 5_000);
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/health`, {
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (res.ok) {
        // Flip the shared breaker back online; all pollers resume immediately.
        backendStatus.recordSuccess();
      }
    } catch {
      /* still offline — the scheduled probe keeps trying */
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  };

  if (status !== "offline") return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        top: 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 60,
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "8px 10px 8px 14px",
        borderRadius: 999,
        background: "var(--surface, #FFFFFF)",
        border: "1px solid var(--border-2, #DADCE0)",
        boxShadow:
          "var(--shadow-1, 0 1px 2px rgba(26,26,26,0.04), 0 4px 14px rgba(26,26,26,0.055))",
        fontSize: 13,
        color: "var(--ink, #16181C)",
        animation: "vanceConnDrop 240ms cubic-bezier(0.16, 1, 0.3, 1) both",
        maxWidth: "calc(100vw - 32px)",
      }}
    >
      <span
        aria-hidden
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "var(--error, #A32D2D)",
          flexShrink: 0,
          animation: "vanceConnPulse 1.4s ease-in-out infinite",
        }}
      />
      <span style={{ whiteSpace: "nowrap", color: "var(--ink-2, #5E6168)" }}>
        Reconnecting to Vance...
      </span>
      <button
        type="button"
        onClick={retryNow}
        disabled={checking}
        style={{
          appearance: "none",
          cursor: checking ? "default" : "pointer",
          padding: "5px 12px",
          borderRadius: 999,
          fontSize: 12.5,
          fontWeight: 600,
          background: "var(--bg-2, #F2F3F4)",
          color: "var(--ink, #16181C)",
          border: "1px solid var(--border, #E6E8EA)",
          opacity: checking ? 0.6 : 1,
          flexShrink: 0,
        }}
      >
        {checking ? "Checking..." : "Retry now"}
      </button>
    </div>
  );
}
