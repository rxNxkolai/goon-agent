/**
 * AgentReachCard — the consent card for the OPTIONAL, CONSENT-GATED Agent-Reach
 * research tool, rendered inside ConnectorsView's "Research tools" section.
 *
 * Agent-Reach (github.com/Panniantong/Agent-Reach) is a user-installed CLI that
 * researches the web + social platforms without paid APIs. Vance does NOT bundle
 * it. It is DISABLED BY DEFAULT and runs only after the user flips the consent
 * toggle here, because it shells the user's installed CLI and some platform
 * backends use the user's social-account cookies (account-ban risk).
 *
 * The enable/consent toggle is a TRUST action, so it uses the ochre
 * var(--approval) treatment (house rule: ochre = trust/approval ONLY).
 *
 * Honest states only:
 *   - CLI absent  -> "Needs setup" with the install hint (pip install agent-reach).
 *   - CLI present, consent off -> toggle off; platforms hidden until enabled.
 *   - CLI present, consent on -> live per-platform status from `doctor`, with a
 *     warning on platforms that use social-account cookies.
 * No fabricated availability.
 */

import type { ReactElement } from "react";
import { IconWorldSearch, IconAlertTriangle, IconExternalLink } from "@tabler/icons-react";
import type { AgentReachStatus, AgentReachPlatform } from "../../hooks/useAgentReach";

interface Props {
  status: AgentReachStatus | null;
  consentGranted: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onToggle: (granted: boolean) => void;
}

export function AgentReachCard({
  status,
  consentGranted,
  loading,
  busy,
  error,
  onToggle,
}: Props): ReactElement {
  const installed = Boolean(status?.installed);
  const platforms = status?.platforms ?? [];
  const upCount = platforms.filter((p) => p.status === "ok").length;

  return (
    <div className="v-card" style={{ padding: "16px 20px" }}>
      <AgentReachStyles />
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
            <div style={{
              width: 32, height: 32, borderRadius: 8, flexShrink: 0,
              background: "var(--bg-2)", border: "0.5px solid var(--border)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <IconWorldSearch size={17} stroke={1.5} style={{ color: "var(--ink-2)" }} />
            </div>
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 15, color: "var(--ink)", fontWeight: 500 }}>
              Agent-Reach
            </span>
            <AgentReachBadge installed={installed} consentGranted={consentGranted} upCount={upCount} />
          </div>

          <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.6, maxWidth: "62ch" }}>
            Research the web and social platforms without paid APIs. It runs a CLI
            you install yourself, so it stays off until you turn it on. Some
            platforms sign in with your own accounts.
          </p>

          {/* CLI absent: honest needs-setup hint */}
          {!installed && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "10px 0 0", lineHeight: 1.6, maxWidth: "62ch" }}>
              Needs setup: install agent-reach (
              <code style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)" }}>pip install agent-reach</code>
              ), then run{" "}
              <code style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)" }}>agent-reach install</code>.
            </p>
          )}

          {/* Consent on + CLI present: live platform availability from doctor */}
          {installed && consentGranted && platforms.length > 0 && (
            <div style={{ display: "flex", gap: 8, margin: "12px 0 0", flexWrap: "wrap" }}>
              {platforms.map((p) => (
                <PlatformChip key={p.name} platform={p} />
              ))}
            </div>
          )}

          {/* Consent on but nothing configured yet */}
          {installed && consentGranted && upCount === 0 && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "10px 0 0", lineHeight: 1.6, maxWidth: "62ch" }}>
              {status?.setup_hint
                || "No platform backend is ready yet. Run agent-reach install --channels, then refresh."}
            </p>
          )}

          {/* Cookie-account-risk warning (only meaningful once enabled) */}
          {installed && consentGranted && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8, margin: "12px 0 0", maxWidth: "62ch" }}>
              <IconAlertTriangle size={14} stroke={1.75} style={{ color: "var(--approval)", flexShrink: 0, marginTop: 2 }} />
              <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.55 }}>
                Twitter, Reddit, Bilibili, and Xiaohongshu sign in with your own
                accounts. Use throwaway accounts if you are cautious about rate limits.
              </span>
            </div>
          )}

          {error && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--error)", margin: "10px 0 0", lineHeight: 1.5 }}>
              {error}
            </p>
          )}
        </div>

        {/* Consent toggle (ochre = trust action) */}
        <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
          <ConsentToggle
            on={consentGranted}
            disabled={busy || loading}
            onChange={(g) => onToggle(g)}
          />
          <span style={{
            fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: consentGranted ? "var(--approval)" : "var(--ink-3)",
          }}>
            {busy ? "Saving…" : consentGranted ? "Enabled" : "Disabled"}
          </span>
        </div>
      </div>

      {!installed && (
        <a
          href="https://github.com/Panniantong/Agent-Reach"
          target="_blank"
          rel="noreferrer"
          className="v-focus"
          style={{
            display: "inline-flex", alignItems: "center", gap: 6, marginTop: 14,
            fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
            textDecoration: "none",
          }}
        >
          About Agent-Reach
          <IconExternalLink size={13} stroke={1.75} />
        </a>
      )}
    </div>
  );
}

/* ── badge ────────────────────────────────────────────────────────────────── */

function AgentReachBadge({
  installed,
  consentGranted,
  upCount,
}: {
  installed: boolean;
  consentGranted: boolean;
  upCount: number;
}) {
  if (!installed) {
    return <span className="v-conn-badge v-conn-badge--muted">Needs setup</span>;
  }
  if (!consentGranted) {
    return <span className="v-conn-badge v-conn-badge--muted">Off</span>;
  }
  if (upCount > 0) {
    return <span className="v-conn-badge v-conn-badge--ok">{upCount} ready</span>;
  }
  return <span className="v-conn-badge v-conn-badge--approval">On, needs a platform</span>;
}

/* ── platform chip ──────────────────────────────────────────────────────────── */

function PlatformChip({ platform }: { platform: AgentReachPlatform }) {
  const ok = platform.status === "ok";
  return (
    <span
      title={platform.message || (ok ? "Ready" : "Not configured")}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6,
        padding: "4px 10px", borderRadius: "var(--r-control)",
        background: "var(--bg-2)",
        border: `0.5px solid ${ok ? "var(--success)" : "var(--border)"}`,
        fontFamily: "var(--font-ui)", fontSize: 12,
        color: ok ? "var(--ink)" : "var(--ink-3)",
      }}
    >
      <span style={{
        width: 6, height: 6, borderRadius: "50%",
        background: ok ? "var(--success)" : "var(--ink-4)",
      }} />
      {platform.label}
      {platform.uses_cookies && (
        <span style={{ color: "var(--approval)", fontSize: 11 }} title="Uses your account cookies">•</span>
      )}
    </span>
  );
}

/* ── consent toggle (ochre when on) ─────────────────────────────────────────── */

function ConsentToggle({
  on,
  disabled,
  onChange,
}: {
  on: boolean;
  disabled: boolean;
  onChange: (granted: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Enable Agent-Reach research"
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`v-ar-toggle v-focus${on ? " v-ar-toggle--on" : ""}`}
    >
      <span className="v-ar-toggle-knob" />
    </button>
  );
}

/* ── styles ──────────────────────────────────────────────────────────────── */

function AgentReachStyles() {
  return (
    <style>{`
      .v-conn-badge--approval { color: var(--approval); border-color: var(--approval-border); }
      .v-ar-toggle {
        position: relative; width: 40px; height: 22px; flex-shrink: 0;
        border-radius: 999px; border: 0.5px solid var(--border-2);
        background: var(--bg-3); cursor: pointer; padding: 0;
        transition: background 160ms ease, border-color 160ms ease;
      }
      .v-ar-toggle:disabled { opacity: 0.6; cursor: default; }
      .v-ar-toggle--on { background: var(--approval); border-color: var(--approval); }
      .v-ar-toggle-knob {
        position: absolute; top: 2px; left: 2px; width: 17px; height: 17px;
        border-radius: 50%; background: #fff;
        box-shadow: 0 1px 2px rgba(0,0,0,0.25);
        transition: transform 160ms ease;
      }
      .v-ar-toggle--on .v-ar-toggle-knob { transform: translateX(18px); }
    `}</style>
  );
}
