/**
 * ConnectorsView - "Connections" as a first-class surface.
 *
 * Connectors are an OPTIONAL fast-path, never a requirement. The most important
 * card on this page is the connectorless truth: Vance can already operate Gmail,
 * Calendar, and Classroom directly through the browser (browser-use) with no
 * connector at all. A connector is just a faster, cleaner path for the same work.
 *
 * Honest states only:
 *   - Google: Not configured (build lacks OAuth creds) vs Not connected vs
 *     Connected (shows account_email + read-only scope). Reuses useGoogle as-is.
 *   - Slack / Notion: "Available soon" (configured:false from useConnectors),
 *     clearly non-functional yet.
 *
 * Props mirror SettingsView: { session, getAuthHeaders }.
 * Owned file. Do not edit App.tsx, Sidebar.tsx, src/index.css, or other views.
 */

import { useMemo } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  IconMail,
  IconCalendar,
  IconSchool,
  IconBrowser,
  IconBrandSlack,
  IconBrandNotion,
  IconRefresh,
  IconExternalLink,
} from "@tabler/icons-react";
import { ScrollArea } from "../ui/ScrollArea";
import { useGoogle } from "../../hooks/useGoogle";
import { useConnectors, type ConnectorInfo } from "../../hooks/useConnectors";
import { useAgentReach } from "../../hooks/useAgentReach";
import { AgentReachCard } from "./AgentReachCard";

interface Props {
  session: Session | null;
  getAuthHeaders: () => Record<string, string>;
}

/* ── Google status taxonomy ───────────────────────────────────────────────── */

type GoogleState = "connected" | "not_connected" | "not_configured";

// "not_configured" means this build has no Google OAuth credentials, so the
// connector cannot run at all. The backend signals this on /connect/google/start
// with "Google OAuth is not configured"; useGoogle maps that to a friendly
// error. We treat that specific error, or an explicit not_configured reason, as
// the build-level gap so we never imply the user simply has not connected yet.
function resolveGoogleState(
  connected: boolean,
  reason: string | null,
  error: string | null,
): GoogleState {
  if (connected) return "connected";
  const buildGap =
    (reason ?? "").toLowerCase() === "not_configured" ||
    /not configured/i.test(error ?? "");
  if (buildGap) return "not_configured";
  return "not_connected";
}

/* ── main view ─────────────────────────────────────────────────────────────── */

export function ConnectorsView({ session, getAuthHeaders }: Props): ReactElement {
  const google = useGoogle(session, getAuthHeaders);
  const connectors = useConnectors(session, getAuthHeaders);
  const agentReach = useAgentReach(session, getAuthHeaders);

  const googleState = useMemo(
    () => resolveGoogleState(google.googleConnected, google.googleReason, google.googleError),
    [google.googleConnected, google.googleReason, google.googleError],
  );

  // "Available soon" connectors come from useConnectors. They are non-functional
  // by design until configured:true, so we only ever render them as soon-cards.
  const soonConnectors = connectors.connectors.filter((c) => !c.configured);

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <ConnectorsStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Connections</span>
            <button
              onClick={() => {
                void google.refreshGoogleStatus();
                void connectors.refresh();
                void agentReach.refresh();
              }}
              className="v-icon-btn v-tip v-focus"
              aria-label="Refresh connections"
              data-tip="Refresh connections"
            >
              <span className="v-icon-glyph">
                <IconRefresh
                  size={15}
                  stroke={1.5}
                  style={google.isGoogleBusy || connectors.loading || agentReach.loading ? { animation: "vanceRotateSlow 1s linear infinite" } : undefined}
                />
              </span>
            </button>
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "26ch", textWrap: "balance",
          }}>
            Connections are optional.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0", maxWidth: "62ch", lineHeight: 1.6, textWrap: "pretty" }}>
            Vance can do the work through the browser without connecting anything. A connector just makes
            the same work faster. You still approve anything risky.
          </p>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "8px 0 0", maxWidth: "62ch", lineHeight: 1.6 }}>
            Local and native actions, like opening an app, need no connector and no model key.
            Connecting a service or running a full browser task is where a model key helps.
          </p>
        </header>

        {/* No connector needed - first-class, the honest connectorless truth */}
        <ConnectorlessCard note={connectors.connectorlessNote} />

        {/* Google card */}
        <section style={{ marginBottom: 24 }}>
          <SectionLabel hint="Connect Gmail, Calendar, and Classroom">Google</SectionLabel>
          <GoogleCard
            state={googleState}
            accountEmail={google.googleAccountEmail}
            scope={google.googleScope}
            busy={google.isGoogleBusy}
            error={google.googleError}
            onConnect={() => void google.onConnectGoogle()}
            onDisconnect={() => void google.onDisconnectGoogle()}
          />
        </section>

        {/* Research tools (optional, consent-gated) */}
        <section style={{ marginBottom: 24 }}>
          <SectionLabel hint="Optional, you turn it on">Research tools</SectionLabel>
          <AgentReachCard
            status={agentReach.status}
            consentGranted={agentReach.consentGranted}
            loading={agentReach.loading}
            busy={agentReach.busy}
            error={agentReach.error}
            onToggle={(g) => void agentReach.setConsent(g)}
          />
        </section>

        {/* Available soon */}
        {soonConnectors.length > 0 && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel hint="Configured connectors, on the way">Available soon</SectionLabel>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 10 }}>
              {soonConnectors.map((c) => (
                <SoonCard key={c.id} connector={c} />
              ))}
            </div>
            {connectors.error && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "10px 2px 0" }}>
                Showing the built-in list. A live connector list is not available on this build.
              </p>
            )}
          </section>
        )}

      </div>
    </ScrollArea>
  );
}

/* ── connectorless card (first-class) ─────────────────────────────────────── */

function ConnectorlessCard({ note }: { note: string }) {
  // Each chip starts the real connectorless action: go Home, open a fresh chat,
  // and seed the composer with an honest browser task. The user reviews and
  // sends. No silent dead clicks. (App.tsx handles ghost:navigate; useChat
  // consumes the ghost:new-chat prefill.)
  const startTask = (prompt: string) => {
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "home" } }));
    window.dispatchEvent(new CustomEvent("ghost:new-chat", { detail: { prefill: prompt } }));
  };
  const channels: Array<{ Icon: typeof IconMail; label: string; prompt: string }> = [
    { Icon: IconMail, label: "Gmail", prompt: "Open Gmail in the browser and triage my inbox: summarize what needs a reply." },
    { Icon: IconCalendar, label: "Calendar", prompt: "Open Google Calendar in the browser and tell me what's on my schedule today." },
    { Icon: IconSchool, label: "Classroom", prompt: "Open Google Classroom in the browser and list what's due this week." },
  ];
  return (
    <section style={{ marginBottom: 24 }}>
      <div className="v-card" style={{ padding: "24px 24px", border: "0.5px solid var(--border-3)", background: "var(--bg-2)" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
          <div style={{
            width: 40, height: 40, borderRadius: 10, flexShrink: 0,
            background: "var(--bg-2)", border: "0.5px solid var(--border)",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <IconBrowser size={20} stroke={1.5} style={{ color: "var(--ink)" }} />
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
              <h2 style={{
                fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 21,
                color: "var(--ink)", margin: 0, letterSpacing: "-0.01em",
              }}>
                No connector needed
              </h2>
              <span className="v-conn-badge v-conn-badge--ink">Always available</span>
            </div>
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: 0, lineHeight: 1.6, maxWidth: "64ch" }}>
              {note}
            </p>
            <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
              {channels.map(({ Icon, label, prompt }) => (
                <button
                  key={label}
                  type="button"
                  className="v-focus v-conn-chip"
                  onClick={() => startTask(prompt)}
                  title={`Have Vance ${label === "Calendar" ? "check your calendar" : label === "Classroom" ? "check Classroom" : "triage Gmail"} through the browser`}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 8,
                    padding: "4px 12px", borderRadius: "var(--r-control)",
                    background: "var(--bg-2)", border: "0.5px solid var(--border)",
                    fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink)",
                    cursor: "pointer",
                  }}
                >
                  <Icon size={14} stroke={1.5} style={{ color: "var(--ink-2)" }} />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Google card ───────────────────────────────────────────────────────────── */

function GoogleCard({
  state,
  accountEmail,
  scope,
  busy,
  error,
  onConnect,
  onDisconnect,
}: {
  state: GoogleState;
  accountEmail: string | null;
  scope: string | null;
  busy: boolean;
  error: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const services: Array<{ Icon: typeof IconMail; label: string }> = [
    { Icon: IconMail, label: "Gmail" },
    { Icon: IconCalendar, label: "Calendar" },
    { Icon: IconSchool, label: "Classroom" },
  ];

  const showError = state === "not_connected" && error;

  return (
    <div className="v-card" style={{ padding: "16px 20px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 15, color: "var(--ink)", fontWeight: 500 }}>
              Google
            </span>
            <GoogleStatusBadge state={state} />
          </div>

          {/* Service chips */}
          <div style={{ display: "flex", gap: 8, margin: "10px 0 0", flexWrap: "wrap" }}>
            {services.map(({ Icon, label }) => (
              <span key={label} style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                padding: "4px 10px", borderRadius: "var(--r-control)",
                background: "var(--bg-2)", border: "0.5px solid var(--border)",
                fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
              }}>
                <Icon size={13} stroke={1.5} />
                {label}
              </span>
            ))}
          </div>

          {/* State detail */}
          <div style={{ marginTop: 12 }}>
            {state === "connected" && (
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6 }}>
                {accountEmail && (
                  <div style={{ color: "var(--ink)", marginBottom: 4 }}>{accountEmail}</div>
                )}
                <ScopeLine scope={scope} />
              </div>
            )}
            {state === "not_connected" && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: 0, lineHeight: 1.6, maxWidth: "60ch" }}>
                Not connected. Connecting grants read-only access so Vance can read your mail,
                calendar, and Classroom faster. Vance can still do this through the browser without it.
              </p>
            )}
            {state === "not_configured" && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: 0, lineHeight: 1.6, maxWidth: "60ch" }}>
                Not connected yet. This build doesn't ship Google sign-in, so the direct connector
                can't run here. Good news: Vance can still work Gmail, Calendar, and Classroom for you
                through the browser, no connector needed.
              </p>
            )}
          </div>

          {showError && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--error)", margin: "10px 0 0", lineHeight: 1.5 }}>
              {error}
            </p>
          )}
        </div>

        {/* Action */}
        <div style={{ flexShrink: 0 }}>
          {state === "connected" && (
            <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={onDisconnect} style={{ fontSize: 13 }}>
              {busy ? "Working…" : "Disconnect"}
            </button>
          )}
          {state === "not_connected" && (
            <button className="v-btn v-btn--primary v-focus" disabled={busy} onClick={onConnect} style={{ fontSize: 13 }}>
              {busy ? "Opening…" : "Connect Google"}
              <span className="v-btn-icon"><IconExternalLink size={14} stroke={1.75} /></span>
            </button>
          )}
          {state === "not_configured" && (
            <span style={{
              display: "inline-block",
              fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
              textTransform: "uppercase", color: "var(--ink-3)",
              background: "var(--bg-2)", padding: "4px 10px",
              borderRadius: "var(--r-control)", border: "0.5px solid var(--border)",
            }}>
              Not configured
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function ScopeLine({ scope }: { scope: string | null }) {
  if (!scope) {
    return (
      <span style={{ color: "var(--ink-3)" }}>Read-only access. Vance never sends without your go-ahead.</span>
    );
  }
  // Scopes are space-delimited; show the trailing path segment for readability.
  const parts = scope.split(/\s+/).filter(Boolean).map((s) => {
    const tail = s.split("/").pop() ?? s;
    return tail;
  });
  return (
    <div>
      <span style={{ color: "var(--ink-3)" }}>Read-only scope: </span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)" }}>
        {parts.join(", ")}
      </span>
    </div>
  );
}

function GoogleStatusBadge({ state }: { state: GoogleState }) {
  if (state === "connected") {
    return <span className="v-conn-badge v-conn-badge--ok">Connected</span>;
  }
  if (state === "not_configured") {
    return <span className="v-conn-badge v-conn-badge--muted">Not configured</span>;
  }
  return <span className="v-conn-badge v-conn-badge--muted">Not connected</span>;
}

/* ── available-soon card ──────────────────────────────────────────────────── */

function SoonCard({ connector }: { connector: ConnectorInfo }) {
  const Icon = connector.id === "slack" ? IconBrandSlack
    : connector.id === "notion" ? IconBrandNotion
    : IconExternalLink;
  return (
    <div
      className="v-card"
      title={`${connector.name} is not available yet`}
      aria-disabled="true"
      style={{ padding: "16px 16px", opacity: 0.7, cursor: "default" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{
          width: 32, height: 32, borderRadius: 8, flexShrink: 0,
          background: "var(--bg-2)", border: "0.5px solid var(--border)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <Icon size={17} stroke={1.5} style={{ color: "var(--ink-3)" }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", fontWeight: 500 }}>
            {connector.name}
          </div>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>
            {connector.note ?? "Available soon."}
          </div>
        </div>
        <span className="v-conn-badge v-conn-badge--muted">Available soon</span>
      </div>
    </div>
  );
}

/* ── shared bits ──────────────────────────────────────────────────────────── */

function SectionLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "0 2px 11px" }}>
      <span className="v-section-label">{children}</span>
      {hint && (
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-4)" }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function ConnectorsStyles() {
  return (
    <style>{`
      .v-conn-badge {
        display: inline-flex; align-items: center;
        font-family: var(--font-mono); font-size: 9.5px; letter-spacing: 0.12em;
        text-transform: uppercase; padding: 2px 8px;
        border-radius: var(--r-control); border: 0.5px solid var(--border);
        white-space: nowrap;
      }
      .v-conn-badge--ok { color: var(--success); border-color: var(--success); }
      .v-conn-badge--muted { color: var(--ink-3); }
      .v-conn-badge--ink { color: var(--ink); border-color: var(--ink-4); }
      .v-conn-chip { transition: border-color 140ms ease, background 140ms ease; }
      .v-conn-chip:hover { border-color: var(--border-2); background: var(--bg-3); }
    `}</style>
  );
}
