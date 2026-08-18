/**
 * ExecutionTimeline — vertical timeline of execution phases.
 *
 * Current phase is rendered with strong ink and a left ledger bar; completed
 * phases are muted; failed / provider_aborted phases are marked with a
 * heavy dark hairline and an explicit label — never hidden, never softened
 * into a green checkmark. provider_aborted is its own first-class state.
 */

import type { ReactElement } from "react";
import { IconCheck } from "@tabler/icons-react";

export type TimelinePhaseKind =
  | "received"
  | "planning"
  | "envelope_requested"
  | "envelope_approved"
  | "envelope_denied"
  | "searching"
  | "reading"
  | "drafting"
  | "tool_call"
  | "awaiting_approval"
  | "approved"
  | "blocked"
  | "completed"
  | "failed"
  | "provider_aborted";

export interface TimelinePhase {
  id: string;
  kind: TimelinePhaseKind;
  ts: string;
  label: string;
  detail?: string;
  toolName?: string;
}

export type TimelineStatus =
  | "running"
  | "completed"
  | "failed"
  | "blocked"
  | "provider_aborted";

interface Props {
  phases: TimelinePhase[];
  currentPhaseId?: string;
  status: TimelineStatus;
}

function kindLabel(kind: TimelinePhaseKind): string {
  switch (kind) {
    case "received":           return "Received";
    case "planning":           return "Planning";
    case "envelope_requested": return "Envelope requested";
    case "envelope_approved":  return "Envelope approved";
    case "envelope_denied":    return "Envelope denied";
    case "searching":          return "Searching";
    case "reading":            return "Reading";
    case "drafting":           return "Drafting";
    case "tool_call":          return "Tool call";
    case "awaiting_approval":  return "Awaiting approval";
    case "approved":           return "Approved";
    case "blocked":            return "Blocked";
    case "completed":          return "Completed";
    case "failed":             return "Failed";
    case "provider_aborted":   return "Provider aborted";
  }
}

function isSerious(kind: TimelinePhaseKind): boolean {
  return kind === "failed" || kind === "provider_aborted" || kind === "envelope_denied" || kind === "blocked";
}

/** Affirming phases — these reached a positive resolution, so they read green
 *  (completion / approval), not neutral grey. */
function isAffirmed(kind: TimelinePhaseKind): boolean {
  return kind === "completed" || kind === "approved" || kind === "envelope_approved";
}

function StatusBanner({ status }: { status: TimelineStatus }) {
  if (status === "running") return null;
  const map: Record<Exclude<TimelineStatus, "running">, { title: string; sub: string; serious: boolean }> = {
    completed:        { title: "Completed",        sub: "Task finished. See work receipt.",                serious: false },
    failed:           { title: "Failed",           sub: "Task did not complete. See last phase for cause.", serious: true  },
    blocked:          { title: "Blocked",          sub: "Awaiting a precondition that did not arrive.",     serious: true  },
    provider_aborted: { title: "Provider aborted", sub: "The model provider closed the stream early. This was not a successful completion.", serious: true },
  };
  const meta = map[status];
  const done = status === "completed";

  // Completed reads affirmed (green); serious states stay heavy ink + ochre trim.
  const borderCol = done ? "color-mix(in srgb, var(--success) 30%, transparent)" : "var(--ink)";
  const borderLeftCol = done ? "var(--success)" : (meta.serious ? "var(--approval)" : "var(--ink)");
  const bg = done ? "var(--success-bg)" : "var(--bg-2)";

  return (
    <div
      role="status"
      style={{
        display: "flex", alignItems: "flex-start", gap: 12,
        padding: "14px 16px",
        border: "0.5px solid " + borderCol,
        borderLeft: "2px solid " + borderLeftCol,
        borderRadius: 6,
        background: bg,
        marginBottom: 18,
      }}
    >
      {done ? (
        <span
          aria-hidden
          style={{
            width: 16, height: 16, marginTop: 1, borderRadius: "50%", flexShrink: 0,
            background: "var(--success)", color: "var(--bg)",
            display: "inline-flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <IconCheck size={11} stroke={2.4} />
        </span>
      ) : (
        <div
          aria-hidden
          style={{
            width: 10, height: 10, marginTop: 4,
            background: meta.serious ? "var(--ink)" : "transparent",
            border: "0.5px solid var(--ink)",
          }}
        />
      )}
      <div>
        <div
          className={done ? "v-success" : undefined}
          style={{
            fontFamily: "var(--font-mono)", fontSize: 10.5, letterSpacing: "0.14em",
            textTransform: "uppercase", marginBottom: 4,
            color: done ? undefined : "var(--ink-2)", fontWeight: 500,
          }}
        >
          {meta.title}
        </div>
        <div style={{ fontSize: 13, color: "var(--ink)", fontFamily: "var(--font-ui)" }}>
          {meta.sub}
        </div>
      </div>
    </div>
  );
}

export function ExecutionTimeline({ phases, currentPhaseId, status }: Props): ReactElement {
  return (
    <div style={{ fontFamily: "var(--font-ui)", color: "var(--ink)" }}>
      <StatusBanner status={status} />

      <ol
        style={{
          listStyle: "none", padding: 0, margin: 0,
          position: "relative",
        }}
      >
        {/* Spine */}
        <div
          aria-hidden
          style={{
            position: "absolute", top: 6, bottom: 6, left: 9,
            width: 0.5, background: "var(--border-2)",
          }}
        />

        {phases.length === 0 && (
          <li style={{ paddingLeft: 28, color: "var(--ink-3)", fontStyle: "italic", fontFamily: "var(--font-display)", fontSize: 13 }}>
            No phases recorded yet.
          </li>
        )}

        {phases.map((p, i) => {
          const isCurrent = p.id === currentPhaseId;
          const serious = isSerious(p.kind);
          const done = !isCurrent && i < phases.length - (status === "running" ? 1 : 0);
          const affirmed = !isCurrent && isAffirmed(p.kind);
          const inkColor =
            isCurrent ? "var(--ink)"
            : serious ? "var(--ink)"
            : affirmed ? "var(--success)"
            : done ? "var(--ink-3)"
            : "var(--ink-2)";

          // Node fill/border: serious = heavy ink square; affirmed = green dot;
          // current = ink dot; otherwise hollow.
          const nodeBg = affirmed ? "var(--success)" : (isCurrent || serious ? "var(--ink)" : "var(--surface)");
          const nodeBorder = affirmed ? "var(--success)" : "var(--ink)";
          const labelColor = serious ? "var(--ink)" : affirmed ? "var(--success)" : "var(--ink-2)";

          return (
            <li
              key={p.id}
              style={{
                position: "relative",
                padding: "12px 0 12px 30px",
                borderBottom: i < phases.length - 1 ? "0.5px solid var(--border)" : "none",
              }}
            >
              {/* Node */}
              <span
                aria-hidden
                style={{
                  position: "absolute", left: 4, top: 16,
                  width: 12, height: 12,
                  borderRadius: serious ? 0 : "50%",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  background: nodeBg,
                  border: "0.5px solid " + nodeBorder,
                  color: "var(--bg)",
                  boxShadow: isCurrent && status === "running"
                    ? "0 0 0 4px var(--bg)"
                    : "none",
                }}
              >
                {affirmed && <IconCheck size={8} stroke={3} />}
              </span>

              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "baseline" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{
                    display: "flex", alignItems: "baseline", gap: 8, marginBottom: 4,
                  }}>
                    <span style={{
                      fontFamily: "var(--font-mono)", fontSize: 10.5, letterSpacing: "0.12em",
                      textTransform: "uppercase",
                      color: labelColor,
                      fontWeight: serious || affirmed || isCurrent ? 500 : 400,
                    }}>
                      {kindLabel(p.kind)}
                    </span>
                    {p.toolName && (
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
                        · {p.toolName}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13.5, color: inkColor, fontWeight: isCurrent ? 500 : 400 }}>
                    {p.label}
                  </div>
                  {p.detail && (
                    <div style={{
                      fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--ink-3)",
                      marginTop: 4, whiteSpace: "pre-wrap",
                    }}>
                      {p.detail}
                    </div>
                  )}
                </div>
                <span style={{
                  fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-3)",
                  flexShrink: 0,
                }}>
                  {new Date(p.ts).toLocaleTimeString()}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
