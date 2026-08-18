/**
 * RunBlock — a run as a work card (engine primitive).
 * Header with live state and mono meta, a 2px progress bar, tool-event
 * rows in the Claude Code grammar, artifact chips. Renders only values the
 * backend reported: no usd, no cost label; no progress, no bar.
 */
import type { ReactElement } from "react";

export interface RunEvent {
  id: string;
  state: "done" | "now" | "todo" | "hold";
  label: string;
  detail?: string;
  meta?: string;
}

export interface RunArtifact {
  id: string;
  label: string;
  onOpen?: () => void;
}

interface Props {
  title: string;
  live?: boolean;
  stateLabel: string;
  meta?: string;
  progressPct?: number | null;
  events: RunEvent[];
  artifacts?: RunArtifact[];
}

const MARKS: Record<RunEvent["state"], string> = { done: "✓", now: "◌", todo: "·", hold: "◈" };

export function RunBlock({ title, live = false, stateLabel, meta, progressPct = null, events, artifacts }: Props): ReactElement {
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg-3)", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, height: 30, padding: "0 11px", fontSize: "var(--t-meta)" }}>
        <b style={{ fontWeight: 600 }}>{title}</b>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: live ? "var(--success)" : "var(--ink-3)" }}>
          {live && <span className="eng-livedot" />}
          {stateLabel}
        </span>
        {meta && (
          <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
            {meta}
          </span>
        )}
      </div>
      {progressPct !== null && (
        <div style={{ height: 2, background: "var(--bg-2)" }}>
          <i style={{ display: "block", height: "100%", width: `${Math.min(100, Math.max(0, progressPct))}%`, background: "var(--ink-2)" }} />
        </div>
      )}
      <div style={{ padding: "6px 6px 7px" }}>
        {events.map((ev) => (
          <div
            key={ev.id}
            className={ev.state === "now" ? "eng-ev eng-ev--now" : "eng-ev"}
            style={ev.state === "todo" ? { opacity: 0.52 } : undefined}
          >
            <span className="eng-ev-mark" style={{ color: ev.state === "done" ? "var(--success)" : ev.state === "now" ? "var(--ink)" : "var(--ink-4)" }}>
              {MARKS[ev.state]}
            </span>
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <b style={{ color: "var(--ink)", fontWeight: 500 }}>{ev.label}</b>
              {ev.detail && <span style={{ color: "var(--ink-2)" }}> · {ev.detail}</span>}
            </span>
            {ev.meta && <span style={{ fontSize: "var(--t-micro)", color: "var(--ink-4)", whiteSpace: "nowrap" }}>{ev.meta}</span>}
          </div>
        ))}
        {artifacts && artifacts.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "4px 5px 2px" }}>
            {artifacts.map((a) => (
              <button key={a.id} type="button" className="eng-artifact" onClick={a.onOpen}>
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
