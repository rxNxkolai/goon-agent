/**
 * TeamsPanel, the Workforce surface inside AgentsView.
 *
 * Vance can plan a team of sub-agents from a single objective. Planning is FREE
 * and INSTANT: it runs no model, so the same objective always yields the same
 * role tree. Running the team needs a funded model or a live OpenClaw runtime,
 * so roles read honestly as Planned / Needs model / Running / Done / Blocked and
 * never imply work has run. No payment, no real sends; risky steps defer to
 * approval.
 *
 * "Run team" is user-initiated: it runs each role against the configured model
 * and renders the real text the model produced (collapsible per role) plus any
 * real file deliverable. An .html deliverable gets an Open action (Blob URL in a
 * new tab) and a Save action; other deliverables show their text. When no model
 * is reachable the run returns honestly and roles stay Needs model. We render
 * only what a model genuinely produced, labelled with which model produced it.
 *
 * Reads/writes via useWorkforce against /api/v3/workforce. No fabricated state.
 */

import { useState, type CSSProperties } from "react";
import {
  IconArrowRight, IconX, IconKey, IconPlayerPlay,
  IconChevronDown, IconChevronRight, IconExternalLink, IconDownload, IconFileText,
} from "@tabler/icons-react";
import {
  useWorkforce,
  type Team, type TeamRole, type RoleStatus, type Deliverable,
  type RunResult, type OutputResult,
} from "../../hooks/useWorkforce";
import { toast } from "../../lib/uiEvents";
import { LimitHint } from "../ui/LimitHint";

// Navigate to Settings via the app-wide ghost:navigate signal (App.tsx listens).
// Lets us point the user at the add-a-key step without threading a nav prop.
function goToSettings(): void {
  try {
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } }));
  } catch {
    /* no-window: no-op */
  }
}

// Local label for workforce role keys. These are plain strings from the backend
// planner ("planner" | "research" | "writer" | "inbox" | "calendar" |
// "operator"), a wider set than the strict Agent role union, so we map them
// here rather than coerce into roleLabel().
function teamRoleLabel(role: string): string {
  const map: Record<string, string> = {
    planner: "Planner", research: "Research", writer: "Writer",
    inbox: "Inbox", calendar: "Calendar", operator: "Operator",
  };
  return map[role] ?? (role.charAt(0).toUpperCase() + role.slice(1));
}

// Status chip taxonomy. Each status carries an honest word + a quiet tone. We
// never invent "running"/"done": those only arrive from a real runner.
const ROLE_CHIP: Record<RoleStatus, { word: string; fg: string; bg: string; border: string }> = {
  planned:     { word: "Planned",     fg: "var(--ink-2)", bg: "var(--bg-3)", border: "var(--border)" },
  needs_model: { word: "Needs model", fg: "var(--approval)", bg: "color-mix(in srgb, var(--approval) 12%, transparent)", border: "color-mix(in srgb, var(--approval) 40%, transparent)" },
  running:     { word: "Running",     fg: "var(--success)", bg: "var(--success-bg)", border: "color-mix(in srgb, var(--success) 40%, transparent)" },
  done:        { word: "Done",        fg: "var(--ink-2)", bg: "var(--bg-3)", border: "var(--border)" },
  blocked:     { word: "Blocked",     fg: "var(--error)", bg: "color-mix(in srgb, var(--error) 10%, transparent)", border: "color-mix(in srgb, var(--error) 35%, transparent)" },
};

function StatusChip({ status }: { status: RoleStatus }) {
  const c = ROLE_CHIP[status] ?? ROLE_CHIP.planned;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      fontSize: 10.5, letterSpacing: "0.04em",
      padding: "2px 8px", borderRadius: 999,
      color: c.fg, background: c.bg, border: `0.5px solid ${c.border}`,
      whiteSpace: "nowrap", flexShrink: 0,
    }}>
      {c.word}
    </span>
  );
}

export function TeamsPanel() {
  const wf = useWorkforce();
  const [objective, setObjective] = useState("");
  const [creating, setCreating] = useState(false);

  const notConfigured = wf.status?.available === false;

  const handleCreate = async () => {
    const text = objective.trim();
    if (!text || creating) return;
    setCreating(true);
    const team = await wf.create(text);
    setCreating(false);
    if (team) {
      setObjective("");
      toast("Team planned. Roles are ready to review.", { type: "success" });
    } else {
      toast("Could not plan a team right now.", { type: "error" });
    }
  };

  return (
    <div>
      {/* Plan-a-team composer. Free + instant; never runs a model. */}
      <div className="v-card" style={{ padding: 18, marginBottom: 18 }}>
        <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 20, color: "var(--ink)", margin: 0 }}>
          Plan a team.
        </h3>
        <p style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.55, margin: "8px 0 14px", maxWidth: "62ch" }}>
          Describe an objective and Vance decomposes it into a team of sub-agents.
          Planning is free and instant: it runs no model, so the same objective
          always yields the same plan. Running the team needs a funded model.
        </p>
        <div style={{ display: "flex", gap: 8, alignItems: "stretch", flexWrap: "wrap" }}>
          <textarea
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void handleCreate(); } }}
            placeholder="e.g. Watch my Google Classroom and draft this week's assignments into a study plan"
            rows={2}
            disabled={notConfigured}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--ink)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
            style={{
              flex: 1, minWidth: 280,
              background: "var(--surface)", border: "0.5px solid var(--border)",
              borderRadius: 8, padding: "10px 12px", fontSize: 13,
              color: "var(--ink)", outline: "none", resize: "vertical",
              fontFamily: "inherit", lineHeight: 1.5, boxSizing: "border-box",
            }}
          />
          <button
            onClick={() => void handleCreate()}
            disabled={!objective.trim() || creating || notConfigured}
            className="v-btn v-btn--primary v-focus"
            style={{ alignSelf: "flex-start" }}
          >
            {creating ? "Planning" : "Plan team"}
            <span className="v-btn-icon"><IconArrowRight size={14} stroke={1.6} /></span>
          </button>
        </div>
        {/* Honest runtime posture. */}
        <p style={{ fontSize: 11, color: "var(--ink-3)", margin: "12px 0 0", lineHeight: 1.5 }}>
          {notConfigured
            ? "Team planning isn't connected yet. It'll light up in a later release."
            : wf.status?.runtime_available
              ? "A runtime is live: planned roles can be executed once a model is funded. Risky steps still defer to approval."
              : "No funded model or live runtime yet, so roles will read as Needs model. Planning is free and works now. No payment, no real sends; risky steps defer to approval."}
        </p>
        {/* Coherent next step: planning works now, running needs a model key. */}
        {!notConfigured && !wf.status?.runtime_available && (
          <AddKeyLink note="To run a planned team, add a model key." />
        )}
      </div>

      {/* Honest run banner: runs on the configured model; no key = needs_model;
          local model output is rough. Shown once there is at least one team. */}
      {!notConfigured && wf.teams.length > 0 && (
        <p style={{
          fontSize: 11, color: "var(--ink-3)", lineHeight: 1.55,
          margin: "0 0 14px", padding: "10px 12px",
          background: "var(--bg-2)", border: "0.5px solid var(--border)",
          borderRadius: 8,
        }}>
          Runs on your configured model. No key set means roles stay Needs model.
          Local model output is rough; add a frontier key in Settings for quality.
        </p>
      )}

      {/* Team list / honest empty + not-configured states. */}
      {notConfigured ? (
        <EmptyCard
          title="Not connected yet"
          body="Team planning will light up in a later release. When it does, planning a team will be free and instant here."
        />
      ) : wf.loading && wf.teams.length === 0 ? (
        <EmptyCard title="Loading teams" body="Reading your planned teams." />
      ) : wf.teams.length === 0 ? (
        <EmptyCard
          title="No teams yet"
          body="Describe an objective above and Vance will plan a team of sub-agents for you to review."
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {wf.teams.map((t) => (
            <TeamCard
              key={t.id}
              team={t}
              onCancel={() => void wf.cancel(t.id)}
              onRun={() => wf.run(t.id)}
              fetchOutput={() => wf.getOutput(t.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TeamCard({ team, onCancel, onRun, fetchOutput }: {
  team: Team;
  onCancel: () => void;
  onRun: () => Promise<RunResult>;
  fetchOutput: () => Promise<OutputResult | null>;
}) {
  const cancelled = team.status === "cancelled";
  const aggregate = TEAM_AGGREGATE[team.status] ?? team.status;

  const [running, setRunning] = useState(false);
  // Honest run feedback: only set from a real RunResult, never assumed.
  const [runReason, setRunReason] = useState<string | null>(null);
  const [runModel, setRunModel] = useState<string | null>(null);
  // Deliverable content fetched lazily from /output. Roles carry their own
  // output inline already; deliverable file bodies come from here.
  const [output, setOutput] = useState<OutputResult | null>(null);

  // The team is mid-run when it reports running, or while our POST is in flight.
  const isRunning = running || team.status === "running";
  // A run produced something real when any role has output or a file landed.
  const hasOutput =
    team.roles.some((r) => (r.output ?? "").trim().length > 0) ||
    (team.deliverables?.length ?? 0) > 0;

  const handleRun = async () => {
    if (isRunning) return;
    setRunning(true);
    setRunReason(null);
    const result = await onRun();
    setRunning(false);
    if (!result.ok) {
      setRunReason(result.reason ?? "");
      toast("Couldn't run the team right now. Give it a moment and try again.", { type: "error" });
      return;
    }
    if (!result.ran) {
      // Honest: nothing executed (no model reachable). Roles stay needs_model.
      setRunReason(result.reason ?? "needs_model");
      toast("No model ran. Add a model key in Settings to execute.", { type: "default" });
      return;
    }
    setRunModel(result.model ?? null);
    // Pull the real deliverable bodies so Open/Save have content.
    const out = await fetchOutput();
    if (out) setOutput(out);
    toast(result.model ? `Team ran on ${result.model}.` : "Team ran.", { type: "success" });
  };

  // Reveal output for a team that already finished in a prior session.
  const handleViewOutput = async () => {
    const out = await fetchOutput();
    if (out) {
      setOutput(out);
      if (out.model) setRunModel(out.model);
    } else {
      toast("No stored output for this team.", { type: "default" });
    }
  };

  const canRun = !cancelled && !isRunning;
  const deliverables = output?.deliverables ?? team.deliverables ?? [];

  return (
    <div className="v-card" style={{ padding: 16, opacity: cancelled ? 0.6 : 1 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className="v-eyebrow" style={{ marginBottom: 4 }}>Objective</div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 18, lineHeight: 1.25, color: "var(--ink)" }}>
            {team.objective}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{isRunning ? "Running" : aggregate}</span>
          {!cancelled && (
            <button
              onClick={onCancel}
              className="v-focus v-tip"
              data-tip="Cancel this team"
              aria-label="Cancel this team"
              style={{
                background: "transparent", border: "0.5px solid var(--border)",
                borderRadius: 6, padding: 4, cursor: "pointer",
                color: "var(--ink-3)", display: "inline-flex",
              }}
            >
              <IconX size={14} stroke={1.6} />
            </button>
          )}
        </div>
      </div>

      {/* Role tree, each sub-agent with its goal + honest status chip. */}
      <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 0 }}>
        {team.roles.map((r, i) => (
          <RoleRow key={r.role + i} role={r} last={i === team.roles.length - 1} />
        ))}
      </div>

      {/* Run controls. Execution is user-initiated and runs on the configured
          model; never unattended, never a fake success. */}
      {!cancelled && (
        <div style={{
          marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--border)",
          display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
        }}>
          <button
            onClick={() => void handleRun()}
            disabled={!canRun}
            className="v-btn v-btn--primary v-focus"
            style={{ opacity: canRun ? 1 : 0.6 }}
          >
            {isRunning ? "Running" : hasOutput ? "Run again" : "Run team"}
            <span className="v-btn-icon"><IconPlayerPlay size={13} stroke={1.6} /></span>
          </button>
          {/* Running a whole team is several agents each making model calls. */}
          {!isRunning && (
            <LimitHint
              intensity="heavy"
              reason="Running a team means each sub-agent makes its own model calls, so it uses your rate limit and budget faster than a single chat."
            />
          )}
          {hasOutput && !output && !isRunning && (
            <button
              onClick={() => void handleViewOutput()}
              className="v-focus"
              style={{
                background: "transparent", border: "0.5px solid var(--border)",
                borderRadius: "var(--r-control)", padding: "5px 10px", cursor: "pointer",
                fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-2)",
              }}
            >
              View output
            </button>
          )}
          {(runModel || output?.model) && (
            <span style={{ fontSize: 10.5, color: "var(--ink-3)" }}>
              Produced by {runModel ?? output?.model}
            </span>
          )}
        </div>
      )}

      {/* Honest run-reason banner: no model ran, with why. Never a fake done. */}
      {runReason && (
        <p style={{
          fontSize: 11, lineHeight: 1.5, margin: "10px 0 0",
          padding: "8px 10px", borderRadius: 6,
          color: "var(--approval)",
          background: "color-mix(in srgb, var(--approval) 10%, transparent)",
          border: "0.5px solid color-mix(in srgb, var(--approval) 35%, transparent)",
        }}>
          {runReason === "needs_model" || runReason === "no_model_available"
            ? "No model ran. With no model key set and local Ollama unreachable, roles stay Needs model. Add a key in Settings, or use a free local one, to execute."
            : "The run didn't complete. Give it a moment and try again."}
        </p>
      )}

      {/* Per-role output, collapsible. Only rendered when a model genuinely
          produced text; an empty role shows nothing. */}
      {hasOutput && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          {team.roles
            .filter((r) => (r.output ?? "").trim().length > 0)
            .map((r, i) => (
              <RoleOutput key={r.role + i} role={r} />
            ))}
        </div>
      )}

      {/* Real file deliverables. .html -> Open (Blob URL) + Save; else text. */}
      {deliverables.length > 0 && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="v-eyebrow">Deliverable{deliverables.length > 1 ? "s" : ""}</div>
          {deliverables.map((d, i) => (
            <DeliverableRow key={d.name + i} deliverable={d} />
          ))}
        </div>
      )}

      {team.note && (
        <p style={{ fontSize: 10.5, color: "var(--ink-3)", lineHeight: 1.5, margin: "12px 0 0", borderTop: "0.5px solid var(--border)", paddingTop: 10 }}>
          {team.note}
        </p>
      )}
    </div>
  );
}

// Collapsible block showing the real text one role's model produced.
function RoleOutput({ role }: { role: TeamRole }) {
  const [open, setOpen] = useState(false);
  const text = role.output ?? "";
  return (
    <div style={{ border: "0.5px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="v-focus"
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 8,
          background: "var(--bg-2)", border: "none", cursor: "pointer",
          padding: "8px 10px", textAlign: "left",
          fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink)",
        }}
        aria-expanded={open}
      >
        {open ? <IconChevronDown size={13} stroke={1.7} /> : <IconChevronRight size={13} stroke={1.7} />}
        <span style={{ fontWeight: 500 }}>{teamRoleLabel(role.role)}</span>
        <span style={{ fontSize: 10.5, color: "var(--ink-3)", marginLeft: "auto" }}>
          {text.length.toLocaleString()} chars
        </span>
      </button>
      {open && (
        <pre style={{
          margin: 0, padding: "10px 12px",
          background: "var(--surface)", borderTop: "0.5px solid var(--border)",
          fontFamily: "var(--font-mono)", fontSize: 11.5, lineHeight: 1.55,
          color: "var(--ink-2)", whiteSpace: "pre-wrap", wordBreak: "break-word",
          maxHeight: 320, overflow: "auto",
        }}>
          {text}
        </pre>
      )}
    </div>
  );
}

function isHtmlName(name: string): boolean {
  return /\.html?$/i.test(name.trim());
}

// One real file artifact. For .html we offer Open (render the genuine content in
// a new tab via a Blob URL) and Save; everything else shows its text inline.
function DeliverableRow({ deliverable }: { deliverable: Deliverable }) {
  const [showText, setShowText] = useState(false);
  const html = isHtmlName(deliverable.name);
  const content = deliverable.content ?? "";
  const hasContent = content.length > 0;

  // Open the genuine HTML in a new tab. We revoke the URL shortly after so we do
  // not leak object URLs; the tab keeps its own copy of the document.
  const openHtml = () => {
    if (!hasContent) {
      toast("No content to open for this file.", { type: "default" });
      return;
    }
    const blob = new Blob([content], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  const save = () => {
    if (!hasContent) {
      toast("No content to save for this file.", { type: "default" });
      return;
    }
    const blob = new Blob([content], { type: html ? "text/html" : "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = deliverable.name || "deliverable.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <div style={{ border: "0.5px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 8,
        padding: "8px 10px", background: "var(--bg-2)", flexWrap: "wrap",
      }}>
        <IconFileText size={14} stroke={1.6} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
        <span style={{ fontSize: 12, color: "var(--ink)", fontWeight: 500, minWidth: 0, wordBreak: "break-all" }}>
          {deliverable.name}
        </span>
        <span style={{ fontSize: 10.5, color: "var(--ink-3)" }}>{formatBytes(deliverable.bytes)}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
          {html && (
            <button
              type="button"
              onClick={openHtml}
              disabled={!hasContent}
              className="v-focus"
              style={deliverableActionStyle(hasContent)}
            >
              <IconExternalLink size={12} stroke={1.7} /> Open
            </button>
          )}
          <button
            type="button"
            onClick={save}
            disabled={!hasContent}
            className="v-focus"
            style={deliverableActionStyle(hasContent)}
          >
            <IconDownload size={12} stroke={1.7} /> Save
          </button>
          {!html && hasContent && (
            <button
              type="button"
              onClick={() => setShowText((v) => !v)}
              className="v-focus"
              style={deliverableActionStyle(true)}
            >
              {showText ? "Hide" : "View"}
            </button>
          )}
        </div>
      </div>
      {/* Non-HTML deliverables render their text inline when expanded. */}
      {!html && showText && hasContent && (
        <pre style={{
          margin: 0, padding: "10px 12px",
          background: "var(--surface)", borderTop: "0.5px solid var(--border)",
          fontFamily: "var(--font-mono)", fontSize: 11.5, lineHeight: 1.55,
          color: "var(--ink-2)", whiteSpace: "pre-wrap", wordBreak: "break-word",
          maxHeight: 320, overflow: "auto",
        }}>
          {content}
        </pre>
      )}
      {/* Honest hint when the file exists but its body was not returned. */}
      {!hasContent && (
        <p style={{
          margin: 0, padding: "8px 10px", fontSize: 10.5, color: "var(--ink-3)",
          borderTop: "0.5px solid var(--border)", background: "var(--surface)", lineHeight: 1.5,
        }}>
          File written to the workspace. Open the team to fetch its content.
        </p>
      )}
    </div>
  );
}

function deliverableActionStyle(enabled: boolean): CSSProperties {
  return {
    display: "inline-flex", alignItems: "center", gap: 5,
    background: "transparent", border: "0.5px solid var(--border)",
    borderRadius: "var(--r-control)", padding: "4px 9px",
    cursor: enabled ? "pointer" : "not-allowed", opacity: enabled ? 1 : 0.5,
    fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-2)",
    whiteSpace: "nowrap",
  };
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const TEAM_AGGREGATE: Record<string, string> = {
  planned: "Planned",
  needs_model: "Needs model",
  running: "Running",
  done: "Done",
  cancelled: "Cancelled",
};

function RoleRow({ role, last }: { role: TeamRole; last: boolean }) {
  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 12,
      padding: "10px 0",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      {/* Tree spine glyph. */}
      <span aria-hidden style={{ color: "var(--ink-4)", fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.6, flexShrink: 0 }}>
        {last ? "└" : "├"}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, color: "var(--ink)", fontWeight: 500 }}>{teamRoleLabel(role.role)}</span>
          <StatusChip status={role.status} />
        </div>
        <p style={{ fontSize: 11.5, color: "var(--ink-2)", lineHeight: 1.5, margin: "4px 0 0" }}>
          {role.goal}
        </p>
      </div>
    </div>
  );
}

// Inline, honest "add a model key" pointer. Planning is free; running needs a
// model, so we send the user to Settings to paste a key. Never a hard gate.
function AddKeyLink({ note }: { note: string }) {
  return (
    <button
      type="button"
      onClick={goToSettings}
      className="v-focus"
      style={{
        display: "inline-flex", alignItems: "center", gap: 7,
        margin: "10px 0 0", padding: "5px 10px",
        background: "var(--bg-2)", border: "0.5px solid var(--border)",
        borderRadius: "var(--r-control)", cursor: "pointer",
        fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-2)",
        transition: "border-color var(--dur-1) var(--ease)",
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "var(--ink-4)")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
    >
      <IconKey size={13} stroke={1.6} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
      <span>{note}</span>
      <span style={{ color: "var(--ink)", fontWeight: 500 }}>Open Settings</span>
      <IconArrowRight size={13} stroke={1.6} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
    </button>
  );
}

function EmptyCard({ title, body }: { title: string; body: string }) {
  return (
    <div style={{
      padding: "48px 40px", textAlign: "center",
      border: "0.5px dashed var(--border)", borderRadius: 14, background: "var(--surface)",
    }}>
      <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0 }}>
        {title}
      </h3>
      <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "8px auto 0", maxWidth: 420, lineHeight: 1.55 }}>
        {body}
      </p>
    </div>
  );
}
