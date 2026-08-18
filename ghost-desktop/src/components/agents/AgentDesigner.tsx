/**
 * AgentDesigner - "Vance designs an agent" modal.
 *
 * The user gives a short brief; Vance (the on-device model, via
 * POST /api/v3/agents/design) authors a full agent spec: name, role, minimalist
 * avatar, accent color, plain-language description, a short first-person
 * personality, the smallest useful tool set, and a conservative autonomy level.
 * The user reviews the result (with its real AgentAvatar) and adds it to the
 * team, or redesigns. Nothing is created or run until the user clicks Add.
 *
 * Honest by construction: when no on-device model is reachable the modal shows a
 * calm "not available" state with the reason, never a dead button and never a
 * fabricated agent. House style: no em dashes.
 */

import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import {
  IconX,
  IconSparkles,
  IconRefresh,
  IconLoader2,
  IconPlus,
} from "@tabler/icons-react";
import { agentsApi } from "../../api/agents";
import { supabase } from "../../supabase";
import {
  specToAgent,
  roleLabel,
  toolFamilyLabel,
  type Agent,
  type AgentSpec,
} from "../../types/agents";
import { AgentAvatar } from "./AgentAvatar";
import { VanceQuestion, type QuestionOption } from "../ui/VanceQuestion";

async function authToken(): Promise<string> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? "dev-token";
  } catch {
    return "dev-token";
  }
}

type Phase =
  | { kind: "checking" }
  | { kind: "intro" }
  | { kind: "clarify" }
  | { kind: "unavailable"; detail: string }
  | { kind: "designing" }
  | { kind: "preview"; spec: AgentSpec }
  | { kind: "error"; message: string };

const AUTONOMY_LABEL: Record<string, string> = {
  ASK_ALWAYS: "Asks before every action",
  AUTO_SAFE: "Auto-runs safe actions only",
  AUTO_MEDIUM: "Auto-runs most actions",
};

// When the brief is thin, Vance asks one Claude-Code-style scoping question
// before designing, so the authored agent fits what the user actually wants.
const CLARIFY_OPTIONS: QuestionOption[] = [
  { id: "inbox", label: "Manage email and calendar", description: "Triage, draft replies, schedule" },
  { id: "research", label: "Research and summarize", description: "Search the web, brief with citations" },
  { id: "browser", label: "Browse and fill forms", description: "Navigate sites, extract, submit" },
  { id: "writer", label: "Write and draft", description: "Emails, posts, documents" },
  { id: "operator", label: "Operate my computer", description: "Open apps, manage files" },
];

const scrim: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 60,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  background: "rgba(12,12,14,0.4)",
  backdropFilter: "blur(4px)",
  WebkitBackdropFilter: "blur(4px)",
};

const card: CSSProperties = {
  width: 520,
  maxWidth: "94vw",
  maxHeight: "88vh",
  overflowY: "auto",
  padding: 22,
  // Liquid-glass surface, extending the command overlay's language to this
  // floating modal. Workspace surfaces stay solid for readability.
  background: "color-mix(in srgb, var(--surface) 82%, transparent)",
  backdropFilter: "blur(20px) saturate(160%)",
  WebkitBackdropFilter: "blur(20px) saturate(160%)",
  borderRadius: 18,
  border: "0.5px solid var(--border)",
  boxShadow:
    "var(--shadow-pop, 0 24px 60px -16px rgba(0,0,0,0.42)), inset 0 1px 0 color-mix(in srgb, #ffffff 50%, transparent)",
};

export function AgentDesigner({
  existingNames,
  onClose,
  onCreate,
}: {
  existingNames: string[];
  onClose: () => void;
  onCreate: (agent: Agent) => void;
}) {
  const [brief, setBrief] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });

  // Check local availability on mount so the control reflects reality.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const token = await authToken();
        const st = await agentsApi.designStatus(token);
        if (!alive) return;
        setPhase(
          st.available
            ? { kind: "intro" }
            : {
                kind: "unavailable",
                detail:
                  "No on-device model is available to design agents. Turn on a local model in Settings, or add a model key.",
              },
        );
      } catch {
        // Status check failed (offline/404). Let the user try anyway; the
        // design call returns an honest reason if it truly cannot run.
        if (alive) setPhase({ kind: "intro" });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Esc closes the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const runDesign = useCallback(async (effectiveBrief: string) => {
    const b = effectiveBrief.trim();
    if (!b) return;
    setPhase({ kind: "designing" });
    try {
      const token = await authToken();
      const res = await agentsApi.design(token, b, existingNames);
      if (res.ok && res.agent) {
        setPhase({ kind: "preview", spec: res.agent });
      } else if (res.reason === "no_local_model") {
        setPhase({
          kind: "unavailable",
          detail:
            res.detail ||
            "No on-device model is available to design agents. Turn on a local model in Settings, or add a model key.",
        });
      } else {
        setPhase({
          kind: "error",
          message:
            res.detail ||
            "Vance could not design an agent from that. Try a more specific brief.",
        });
      }
    } catch {
      setPhase({
        kind: "error",
        message:
          "Could not reach Vance Core. Make sure it is running, then try again.",
      });
    }
  }, [existingNames]);

  // Decide whether to clarify first (thin brief) or design straight away.
  const startDesign = useCallback(() => {
    const b = brief.trim();
    if (!b) return;
    if (b.length < 24) { setPhase({ kind: "clarify" }); return; }
    void runDesign(b);
  }, [brief, runDesign]);

  const add = useCallback(() => {
    if (phase.kind !== "preview") return;
    onCreate(specToAgent(phase.spec));
  }, [phase, onCreate]);

  const spec = phase.kind === "preview" ? phase.spec : null;

  return (
    <div style={scrim} onClick={onClose}>
      <style>{"@keyframes vSpin{to{transform:rotate(360deg)}}"}</style>
      <div
        style={card}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Design an agent"
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 16 }}>
          <div>
            <div className="v-eyebrow">Vance designs</div>
            <h2
              style={{
                fontFamily: "var(--font-display)",
                fontWeight: 300,
                fontSize: 26,
                lineHeight: 1.05,
                letterSpacing: "-0.01em",
                color: "var(--ink)",
                margin: "4px 0 0",
              }}
            >
              A new agent.
            </h2>
          </div>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            style={iconBtn}
          >
            <IconX size={16} stroke={1.75} />
          </button>
        </div>

        {/* Phase: checking */}
        {phase.kind === "checking" && (
          <div style={muted}>
            <IconLoader2 size={15} stroke={2} style={{ animation: "vSpin 0.8s linear infinite" }} /> Checking your on-device model...
          </div>
        )}

        {/* Phase: intro (brief entry) */}
        {phase.kind === "intro" && (
          <>
            <p style={helpText}>
              Describe what you want this agent to do. Vance picks the role,
              avatar, personality, and the tools it needs. You review before it
              joins your team.
            </p>
            <textarea
              autoFocus
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="e.g. an agent that watches my inbox for invoices and files them"
              rows={3}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") startDesign();
              }}
              style={textarea}
            />
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14 }}>
              <button
                type="button"
                className="v-btn v-btn--primary v-focus"
                onClick={startDesign}
                disabled={!brief.trim()}
              >
                <IconSparkles size={15} stroke={1.75} style={{ flexShrink: 0 }} />
                Design agent
              </button>
              <span style={{ fontSize: 11.5, color: "var(--ink-4)" }}>
                Runs on your device. Nothing is created until you add it.
              </span>
            </div>
          </>
        )}

        {/* Phase: designing */}
        {phase.kind === "designing" && (
          <div style={muted}>
            <IconLoader2 size={15} stroke={2} style={{ animation: "vSpin 0.8s linear infinite" }} /> Vance is designing your agent...
          </div>
        )}

        {/* Phase: clarify (Vance asks one scoping question for a thin brief) */}
        {phase.kind === "clarify" && (
          <VanceQuestion
            question="What should this agent mainly do?"
            options={CLARIFY_OPTIONS}
            allowOther
            otherPlaceholder="Or describe it in your own words"
            submitLabel="Design it"
            onAnswer={({ selected, text }) => {
              const labels = selected
                .map((id) => CLARIFY_OPTIONS.find((o) => o.id === id)?.label)
                .filter((x): x is string => Boolean(x));
              const extra = [...labels, text].filter(Boolean).join("; ");
              void runDesign(extra ? `${brief.trim()}. Focus: ${extra}` : brief);
            }}
            onChat={() => void runDesign(brief)}
          />
        )}

        {/* Phase: unavailable */}
        {phase.kind === "unavailable" && (
          <>
            <p style={{ ...helpText, color: "var(--ink-2)" }}>{phase.detail}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button type="button" className="v-btn v-focus" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}

        {/* Phase: error */}
        {phase.kind === "error" && (
          <>
            <p style={{ ...helpText, color: "var(--ink-2)" }}>{phase.message}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
              <button
                type="button"
                className="v-btn v-btn--primary v-focus"
                onClick={() => setPhase({ kind: "intro" })}
              >
                <IconRefresh size={15} stroke={1.75} style={{ flexShrink: 0 }} /> Try again
              </button>
            </div>
          </>
        )}

        {/* Phase: preview */}
        {spec && (
          <>
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 14,
                padding: 16,
                borderRadius: 14,
                border: "0.5px solid var(--border)",
                background: "var(--bg-2)",
              }}
            >
              <AgentAvatar
                type={spec.avatar_type}
                accentHex={spec.accent_hex}
                size={48}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="v-eyebrow" style={{ marginBottom: 3 }}>
                  {roleLabel(spec.role)}
                </div>
                <div
                  style={{
                    fontFamily: "var(--font-display)",
                    fontWeight: 400,
                    fontSize: 22,
                    lineHeight: 1.1,
                    color: "var(--ink)",
                  }}
                >
                  {spec.name}
                </div>
                <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.5, margin: "8px 0 0" }}>
                  {spec.description}
                </p>
                {spec.system_instructions && (
                  <p
                    style={{
                      fontSize: 12.5,
                      color: "var(--ink-3)",
                      lineHeight: 1.55,
                      margin: "10px 0 0",
                      fontStyle: "italic",
                    }}
                  >
                    {spec.system_instructions}
                  </p>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                  {spec.tools_allowed.map((t) => (
                    <span key={t} style={chip}>
                      {toolFamilyLabel(t)}
                    </span>
                  ))}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--ink-4)", marginTop: 10 }}>
                  {AUTONOMY_LABEL[spec.autonomy_level] ?? spec.autonomy_level}
                  {"  -  permissions stay conservative until you widen them"}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 16 }}>
              <button type="button" className="v-btn v-btn--primary v-focus" onClick={add}>
                <IconPlus size={15} stroke={1.75} style={{ flexShrink: 0 }} /> Add to team
              </button>
              <button
                type="button"
                className="v-btn v-focus"
                onClick={() => setPhase({ kind: "intro" })}
              >
                <IconRefresh size={15} stroke={1.75} style={{ flexShrink: 0 }} /> Redesign
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const iconBtn: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 30,
  height: 30,
  flexShrink: 0,
  border: "none",
  borderRadius: 8,
  background: "transparent",
  color: "var(--ink-3)",
  cursor: "pointer",
};

const muted: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 9,
  fontSize: 13,
  color: "var(--ink-3)",
  padding: "10px 0",
};

const helpText: CSSProperties = {
  fontSize: 13,
  lineHeight: 1.55,
  color: "var(--ink-2)",
  margin: "0 0 14px",
};

const textarea: CSSProperties = {
  width: "100%",
  resize: "none",
  padding: "11px 13px",
  borderRadius: 12,
  border: "0.5px solid var(--border-2)",
  background: "var(--bg-3)",
  color: "var(--ink)",
  fontSize: 14,
  lineHeight: 1.5,
  fontFamily: "var(--font-ui)",
  outline: "none",
};

const chip: CSSProperties = {
  fontSize: 11,
  color: "var(--ink-2)",
  padding: "3px 8px",
  borderRadius: 999,
  background: "var(--bg-3)",
  border: "0.5px solid var(--border)",
};

export default AgentDesigner;
