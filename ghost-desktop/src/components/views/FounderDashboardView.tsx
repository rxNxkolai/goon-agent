/**
 * Vance v3 — Founder dashboard. Gated to founder email + ghost:founder_mode.
 */
import { IconCircleCheck, IconCircleX } from "@tabler/icons-react";
import { useTelemetrySummary } from "../../hooks/useTelemetrySummary";
import { useBackendHealth } from "../../hooks/useBackendHealth";

export function FounderDashboardView() {
  const telemetry = useTelemetrySummary();
  const { health, online } = useBackendHealth();

  return (
    <div style={{ flex: 1, overflowY: "auto", padding: "32px 40px" }}>
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 32, color: "var(--ink)", margin: 0, marginBottom: 6 }}>Founder.</h1>
        <p style={{ fontSize: 12, color: "var(--ink-3)", fontFamily: "var(--font-mono)", margin: "0 0 24px" }}>Visible only to allow-listed accounts.</p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginBottom: 20 }}>
          <Stat value={telemetry.data ? String(telemetry.data.total_calls ?? 0) : "—"} label="Calls (24h)" />
          <Stat value={telemetry.data ? `$${(telemetry.data.total_cost_usd ?? 0).toFixed(2)}` : "—"} label="Spend (24h)" />
          <Stat value={telemetry.data ? String(telemetry.data.total_tokens_out ?? 0) : "—"} label="Tokens out" />
          <Stat value={telemetry.data ? `${Math.round((telemetry.data.cache_hit_ratio ?? 0) * 100)}%` : "—"} label="Cache hit" />
        </div>

        <div className="v-card" style={{ padding: 16 }}>
          <div style={{ fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 8 }}>Backend</div>
          <div style={{ fontSize: 13, color: "var(--ink)", fontFamily: "var(--font-mono)", display: "flex", alignItems: "center", gap: 6 }}>
            {online ? (
              <IconCircleCheck size={14} stroke={1.5} style={{ color: "var(--success)" }} />
            ) : (
              <IconCircleX size={14} stroke={1.5} style={{ color: "var(--error)" }} />
            )}
            <span>{online ? "online" : "offline"}{health.activeProvider ? ` · ${health.activeProvider}` : ""}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="v-card" style={{ padding: "14px 16px" }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 22, color: "var(--ink)" }}>{value}</div>
      <div style={{ fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.06em", textTransform: "uppercase", marginTop: 2 }}>{label}</div>
    </div>
  );
}
