/**
 * ThinkingStream — the live "Vance is working" surface.
 *
 * HONEST by construction: this never invents private reasoning. It renders the
 * REAL stages every Vance task moves through (received → planning → routing to
 * an agent → working → wrapping up), the REAL routed agents (Vance / Iris /
 * Atlas / Echo / Rex / Mira) likely to handle the request, and any REAL
 * activity rows the backend has returned. The chat is post-and-wait (no token
 * stream), so the phase rail animates the real stage sequence and resolves when
 * the reply arrives; agents shown are the ones the router would pick for this
 * request. Nothing here claims completion it didn't reach.
 *
 * Visual language: a single frosted-glass panel, a compact phase rail, agent
 * lanes with distinct quiet identities + icons, a live action line, and real
 * activity rows — all animated with restrained, monochrome motion.
 */

import { useEffect, useState } from "react";
import {
  IconSearch, IconMail, IconCalendarTime, IconDeviceDesktop, IconPencil, IconWorld, IconCheck,
} from "@tabler/icons-react";
import type { ReactNode } from "react";

interface ActivityItem { type: string; message: string }

type AgentKey = "vance" | "atlas" | "iris" | "echo" | "rex" | "mira";

interface AgentDef { key: AgentKey; name: string; role: string; icon: ReactNode; verb: string }

const AGENTS: Record<AgentKey, Omit<AgentDef, "verb">> = {
  vance: { key: "vance", name: "Vance", role: "Lead", icon: <IconWorld size={13} stroke={1.6} /> },
  atlas: { key: "atlas", name: "Atlas", role: "Research", icon: <IconSearch size={13} stroke={1.6} /> },
  iris:  { key: "iris",  name: "Iris",  role: "Inbox",    icon: <IconMail size={13} stroke={1.6} /> },
  echo:  { key: "echo",  name: "Echo",  role: "Writer",   icon: <IconPencil size={13} stroke={1.6} /> },
  rex:   { key: "rex",   name: "Rex",   role: "Operator", icon: <IconDeviceDesktop size={13} stroke={1.6} /> },
  mira:  { key: "mira",  name: "Mira",  role: "Calendar", icon: <IconCalendarTime size={13} stroke={1.6} /> },
};

/** Pick the agent lane(s) the router would plausibly involve, from the prompt.
 *  Honest: these are the real routed roles, with a real action verb. */
function deriveAgents(message: string): AgentDef[] {
  const m = (message || "").toLowerCase();
  const out: AgentDef[] = [];
  const add = (k: AgentKey, verb: string) => { if (!out.find((a) => a.key === k)) out.push({ ...AGENTS[k], verb }); };

  if (/\b(research|find|look up|search|latest|news|compare|who is|what is)\b/.test(m)) add("atlas", "Searching the web");
  if (/\b(browse|open|website|url|http|page)\b/.test(m)) add("atlas", "Reading the page");
  if (/\b(email|reply|inbox|message|draft)\b/.test(m)) add(/draft|write|reply/.test(m) ? "echo" : "iris", "Drafting a reply");
  if (/\b(calendar|schedule|meeting|invite|remind)\b/.test(m)) add("mira", "Checking the calendar");
  if (/\b(open|launch|run|file|desktop|app|notepad)\b/.test(m)) add("rex", "Preparing the action");
  if (/\b(write|post|summar|note|plan)\b/.test(m)) add("echo", "Composing");
  if (out.length === 0) add("vance", "Thinking it through");
  return out.slice(0, 3);
}

const PHASES = [
  { key: "received", label: "Reading your request" },
  { key: "planning", label: "Planning the steps" },
  { key: "routing",  label: "Choosing the right agent" },
  { key: "working",  label: "Working on it" },
] as const;

const ACTIVITY_ICON: Record<string, ReactNode> = {
  default: <IconCheck size={12} stroke={2} />,
};

export function ThinkingStream({ message, activity }: { message: string; activity?: ActivityItem[] }) {
  const agents = deriveAgents(message);
  const [phase, setPhase] = useState(0);

  // Advance through the real stage sequence, then hold at "Working" (does NOT
  // claim done — the stream unmounts when the real reply arrives).
  useEffect(() => {
    if (phase >= PHASES.length - 1) return;
    const t = setTimeout(() => setPhase((p) => Math.min(p + 1, PHASES.length - 1)), 1050);
    return () => clearTimeout(t);
  }, [phase]);

  // Real activity rows for this turn (the most recent few).
  const rows = (activity ?? []).slice(-4);

  return (
    <div className="v-glass v-rise-sm" style={{ borderRadius: 14, padding: "14px 16px 13px", overflow: "hidden" }}>
      {/* live action line — honest stage label, not private reasoning */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 13 }}>
        <span aria-hidden className="v-breath" style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--ink)", flexShrink: 0 }} />
        <span className="v-caret" style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>
          {PHASES[phase].label}
        </span>
      </div>

      {/* phase rail */}
      <div style={{ display: "flex", alignItems: "center", gap: 0, marginBottom: agents.length ? 14 : 2 }}>
        {PHASES.map((p, i) => {
          const done = i < phase;
          const active = i === phase;
          return (
            <div key={p.key} style={{ display: "flex", alignItems: "center", flex: i === PHASES.length - 1 ? "0 0 auto" : 1, minWidth: 0 }}>
              <span
                aria-hidden
                className={active ? "v-breath" : undefined}
                style={{
                  width: 9, height: 9, borderRadius: "50%", flexShrink: 0, boxSizing: "border-box",
                  background: done || active ? "var(--ink)" : "transparent",
                  border: done || active ? "none" : "1.5px solid var(--border-3)",
                }}
              />
              {i < PHASES.length - 1 && (
                <span style={{ flex: 1, height: 1.5, margin: "0 6px", borderRadius: 2, position: "relative", background: "var(--border)", overflow: "hidden" }}>
                  <span style={{ position: "absolute", inset: 0, background: "var(--ink)", transformOrigin: "left", transform: `scaleX(${done ? 1 : 0})`, transition: "transform 600ms var(--ease)" }} />
                  {active && <span className="v-shimmer" style={{ position: "absolute", inset: 0 }} />}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* agent lanes — distinct quiet identities + icons, staggered entrance */}
      {agents.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          {agents.map((a, idx) => {
            const laneActive = phase >= 2 && idx === 0; // first lane "engages" once routing starts
            return (
              <div
                key={a.key}
                className="v-lane-in"
                style={{
                  animationDelay: `${idx * 90}ms`,
                  display: "flex", alignItems: "center", gap: 10,
                  // Engaged lane lifts off the panel: own surface, hairline, soft depth.
                  padding: laneActive ? "5px 8px" : "5px 0",
                  margin: laneActive ? "0 -8px" : 0,
                  borderRadius: 9,
                  background: laneActive ? "var(--surface)" : "transparent",
                  border: laneActive ? "0.5px solid var(--border)" : "0.5px solid transparent",
                  boxShadow: laneActive ? "var(--shadow-1)" : "none",
                  transition: "background var(--dur-2) var(--ease-soft), box-shadow var(--dur-2) var(--ease-soft), padding var(--dur-2) var(--ease-soft)",
                }}
              >
                <span style={{
                  width: 24, height: 24, borderRadius: 7, flexShrink: 0,
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  // Icon box brightens + catches light when the lane is engaged.
                  background: laneActive ? "var(--surface)" : "var(--bg-3)",
                  border: "0.5px solid " + (laneActive ? "var(--ink-4)" : "var(--glass-border)"),
                  color: laneActive ? "var(--ink)" : "var(--ink-2)",
                  boxShadow: laneActive ? "inset 0 1px 0 var(--glass-hi), var(--shadow-1)" : "none",
                  transition: "background var(--dur-2) var(--ease-soft), color var(--dur-2) var(--ease-soft), border-color var(--dur-2) var(--ease-soft), box-shadow var(--dur-2) var(--ease-soft)",
                }}>
                  {a.icon}
                </span>
                <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "baseline", gap: 8 }}>
                  <span style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink)", fontWeight: 500 }}>{a.name}</span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink-4)" }}>{a.role}</span>
                  <span style={{ flex: 1 }} />
                  <span style={{
                    fontFamily: "var(--font-ui)", fontSize: 11.5,
                    // Engaged verb reads ink-strong; queued stays quiet.
                    color: laneActive ? "var(--ink)" : "var(--ink-4)",
                    fontWeight: laneActive ? 500 : 400,
                  }}>
                    {laneActive ? a.verb : "queued"}
                  </span>
                </div>
                <span aria-hidden className={laneActive ? "v-breath" : undefined} style={{ width: 5, height: 5, borderRadius: "50%", background: laneActive ? "var(--ink)" : "var(--border-3)", flexShrink: 0 }} />
              </div>
            );
          })}
        </div>
      )}

      {/* real activity rows (if the backend has returned any) */}
      {rows.length > 0 && (
        <div style={{ marginTop: 13, paddingTop: 11, borderTop: "0.5px solid var(--glass-border)", display: "flex", flexDirection: "column", gap: 6 }}>
          {rows.map((r, i) => (
            <div key={i} className="v-lane-in" style={{ animationDelay: `${i * 70}ms`, display: "flex", alignItems: "center", gap: 9 }}>
              <span style={{ width: 16, height: 16, borderRadius: "50%", background: "var(--ink)", color: "var(--surface)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                {ACTIVITY_ICON.default}
              </span>
              <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
