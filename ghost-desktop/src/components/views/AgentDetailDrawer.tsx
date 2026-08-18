/**
 * AgentDetailDrawer — Vance AGENTS drill-in (UI revamp 2026-06-10).
 *
 * A .v-drawer slide-over (with .v-scrim backdrop) that opens when a roster card
 * is clicked. It reads who the agent is, what it does, the tools + permissions
 * it carries, and its recent runs — then offers one forward action: send it a
 * task. The action mirrors the app's existing agent-select mechanism exactly:
 * localStorage "ghost:agents:active_route" + navigate home + dispatch the
 * ghost:new-chat / ghost:agents:run signals (same keys as AgentsView's onRun).
 *
 * Visual + additive only. No new hooks, no data writes. Recent runs are pulled
 * from the real recentActivity source passed in by the view; when there is no
 * data the section is honestly labelled rather than faked.
 */
import { useEffect } from "react";
import {
  IconArrowRight,
  IconCheck,
  IconAlertTriangle,
  IconClock,
  IconDots,
} from "@tabler/icons-react";
import {
  type Agent,
  type AgentActivity,
  toolFamilyLabel,
  roleLabel,
} from "../../types/agents";
import { toast } from "../../lib/uiEvents";
import { AgentAvatar } from "../agents/AgentAvatar";

// The recentActivity() source projects rows down to { ts, kind, summary } —
// the drawer only needs those three fields, so it accepts that shape directly.
type RecentRun = { ts: string; kind: AgentActivity["kind"]; summary: string };

// Human-readable permission chips — only the capabilities that are actually
// granted are surfaced, so the list reads as "what it can touch", not a schema.
function grantedPermissions(a: Agent): string[] {
  const p = a.permissions;
  const out: string[] = [];
  if (p.can_read_email) out.push("Read email");
  if (p.can_send_email) out.push("Send email");
  if (p.can_open_apps) out.push("Open apps");
  if (p.can_browse_web) out.push("Browse web");
  if (p.can_read_files) out.push("Read files");
  if (p.can_write_files) out.push("Write files");
  if (p.can_delete_files) out.push("Delete files");
  if (p.can_take_screenshots) out.push("Take screenshots");
  return out;
}

function autonomyLabel(a: Agent): string {
  switch (a.autonomy_level) {
    case "ASK_ALWAYS":  return "Asks every time";
    case "AUTO_SAFE":   return "Acts within scope";
    case "AUTO_MEDIUM": return "Acts, money capped";
  }
}

function memoryLabel(scope: Agent["memory_scope"]): string {
  switch (scope) {
    case "shared":       return "Shared memory";
    case "isolated":     return "Isolated memory";
    case "session_only": return "Session only";
  }
}

const RUN_ICON: Record<RecentRun["kind"], React.ReactNode> = {
  task_started:     <IconArrowRight size={13} stroke={1.6} />,
  task_done:        <IconCheck size={13} stroke={1.8} />,
  task_failed:      <IconAlertTriangle size={13} stroke={1.6} />,
  approval_pending: <IconClock size={13} stroke={1.6} />,
  note:             <IconDots size={13} stroke={1.6} />,
};

const RUN_TONE: Record<RecentRun["kind"], string> = {
  task_started:     "var(--ink-3)",
  task_done:        "var(--success)",
  task_failed:      "var(--error)",
  approval_pending: "var(--approval)",
  note:             "var(--ink-3)",
};

export function AgentDetailDrawer({
  agent,
  recentRuns,
  onClose,
}: {
  agent: Agent;
  /** Real recent activity for this agent (most-recent-first). Empty when none. */
  recentRuns: RecentRun[];
  onClose: () => void;
}) {
  // Escape closes — matches the modal contract elsewhere in the view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tools = agent.tools_allowed;
  const perms = grantedPermissions(agent);

  // Send a task to this agent — identical mechanism to AgentsView.onRun:
  // lock the active route, go home, signal a fresh chat + the run intent.
  const sendTask = () => {
    try { localStorage.setItem("ghost:agents:active_route", agent.id); } catch { /* noop */ }
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "home" } }));
    window.dispatchEvent(new CustomEvent("ghost:new-chat"));
    window.dispatchEvent(new CustomEvent("ghost:agents:run", { detail: { agentId: agent.id, agentName: agent.name } }));
    toast(`${agent.name} is ready for your task`, { type: "success" });
    onClose();
  };

  return (
    <>
      <div className="v-scrim" onMouseDown={onClose} aria-hidden />
      <aside
        className="v-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${agent.name} details`}
        style={{ display: "flex", flexDirection: "column" }}
      >
        {/* Accent spine — the agent's tint, mirroring the roster card. */}
        <span aria-hidden style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: agent.accent_hex, opacity: 0.85 }} />

        <div style={{ padding: "26px 28px 28px", display: "flex", flexDirection: "column", gap: 22, flex: 1 }}>
          {/* Header — identity. Role eyebrow, then the given name in Cormorant. */}
          <header style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
            <AgentAvatar role={agent.role} type={agent.avatar_type} accentHex={agent.accent_hex} size={52} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="v-eyebrow" style={{ marginBottom: 4 }}>{roleLabel(agent.role)}</div>
              <h2 style={{
                fontFamily: "var(--font-display)", fontWeight: 300,
                fontSize: 30, lineHeight: 1.04, letterSpacing: "-0.01em",
                color: "var(--ink)", margin: 0,
              }}>
                {agent.name}
              </h2>
            </div>
            <button
              onClick={onClose}
              className="v-focus v-tip"
              data-tip="Close · Esc"
              aria-label="Close"
              style={{
                flexShrink: 0, background: "transparent", border: "none",
                color: "var(--ink-3)", cursor: "pointer", padding: "4px 8px",
                borderRadius: 8, display: "flex", alignItems: "center",
                lineHeight: 1, fontSize: 20,
                transition: "color var(--dur-1) var(--ease), background var(--dur-1) var(--ease)",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.color = "var(--ink)"; e.currentTarget.style.background = "var(--bg-3)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = "var(--ink-3)"; e.currentTarget.style.background = "transparent"; }}
            >
              ×
            </button>
          </header>

          {/* What it does. */}
          <section>
            <div className="v-section-label" style={{ marginBottom: 8 }}>What it does</div>
            <p style={{ fontSize: 13.5, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
              {agent.description}
            </p>
          </section>

          {/* How it operates — autonomy + memory as quiet ink pills. */}
          <section>
            <div className="v-section-label" style={{ marginBottom: 10 }}>How it operates</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <span className="v-pill" style={{ fontSize: 11.5 }}>{autonomyLabel(agent)}</span>
              <span className="v-pill" style={{ fontSize: 11.5 }}>{memoryLabel(agent.memory_scope)}</span>
            </div>
          </section>

          {/* Tools. */}
          {tools.length > 0 && (
            <section>
              <div className="v-section-label" style={{ marginBottom: 10 }}>Tools</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {tools.map((t) => (
                  <span key={t} className="v-pill" style={{ fontSize: 11.5 }}>{toolFamilyLabel(t)}</span>
                ))}
              </div>
            </section>
          )}

          {/* Assigned skills — marketplace skills/plugins routed to this agent. */}
          {(agent.assigned_skills ?? []).length > 0 && (
            <section>
              <div className="v-section-label" style={{ marginBottom: 10 }}>Assigned skills</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {(agent.assigned_skills ?? []).map((s) => (
                  <span key={s} className="v-pill" style={{ fontSize: 11.5 }}>
                    {s.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Permissions — only what's actually granted. */}
          {perms.length > 0 && (
            <section>
              <div className="v-section-label" style={{ marginBottom: 10 }}>Permissions</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {perms.map((p) => (
                  <span key={p} className="v-pill" style={{ fontSize: 11.5 }}>
                    <IconCheck size={11} stroke={2} style={{ color: "var(--success)", flexShrink: 0 }} />
                    {p}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Recent runs — real data from recentActivity, honest empty state. */}
          <section>
            <div className="v-section-label" style={{ marginBottom: 10 }}>Recent runs</div>
            {recentRuns.length === 0 ? (
              <div style={{
                padding: "20px 16px", textAlign: "center",
                border: "0.5px dashed var(--border)", borderRadius: 10,
                background: "var(--bg-2)",
              }}>
                <p style={{ fontSize: 12.5, color: "var(--ink-3)", margin: 0, lineHeight: 1.55 }}>
                  No runs recorded yet. They'll appear here once {agent.name} starts working on a task.
                </p>
              </div>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                {recentRuns.slice(0, 6).map((r, i) => (
                  <li key={`${r.ts}-${i}`} style={{
                    display: "flex", alignItems: "flex-start", gap: 10,
                    padding: "10px 12px", borderRadius: 8,
                    border: "0.5px solid var(--border)", background: "var(--surface)",
                  }}>
                    <span style={{ color: RUN_TONE[r.kind], flexShrink: 0, marginTop: 1, display: "flex" }}>
                      {RUN_ICON[r.kind]}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: "var(--ink)", lineHeight: 1.45 }}>{r.summary}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-3)", marginTop: 3 }}>
                        {new Date(r.ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Footer CTA — sticky, the one forward action. */}
        <footer style={{
          position: "sticky", bottom: 0,
          padding: "16px 28px 22px",
          background: "linear-gradient(to top, var(--surface) 70%, transparent)",
          borderTop: "0.5px solid var(--border)",
        }}>
          <button
            onClick={sendTask}
            disabled={agent.enabled === false}
            className="v-btn v-btn--primary v-btn--lg v-btn--block v-focus"
            title={agent.enabled === false ? "Enable this agent to send it a task" : undefined}
          >
            Send a task to {agent.name}
            <span className="v-btn-icon"><IconArrowRight size={16} stroke={1.6} /></span>
          </button>
          {agent.enabled === false && (
            <p style={{ fontSize: 11.5, color: "var(--ink-3)", textAlign: "center", margin: "8px 0 0" }}>
              This agent is paused. Enable it to send a task.
            </p>
          )}
        </footer>
      </aside>
    </>
  );
}
