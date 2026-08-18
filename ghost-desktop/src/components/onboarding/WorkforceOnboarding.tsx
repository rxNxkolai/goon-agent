/**
 * WorkforceOnboarding - the premium first-run experience.
 *
 * This replaces the old slide-style OnboardingTour and removes the crashing
 * "open calculator" first-win entirely. It is framed as COMMISSIONING your AI
 * workforce, not a tour:
 *
 *   1  IDENTITY    : name the assistant + pick a vibe (writes the real identity
 *                    store + applies the matching theme; persona is best-effort).
 *   2  CONTEXT     : point Vance at folders to index (real context scan, with
 *                    consent + deny-list visible) and/or describe your work in a
 *                    textbox saved to memory. This is what personalizes Vance.
 *   3  WORKFLOWS   : capture 1 to 3 things you want Vance to run, and see a
 *                    tailored team proposed for the first one.
 *   4  READY       : a recap of what Vance learned, plus a NON-BLOCKING button
 *                    that dispatches a real first run on one of YOUR workflows
 *                    via /api/v3/workforce (create + run). Finishing never waits
 *                    on the run. Honest that it runs on the free local model.
 *
 * Reliability: every async/backend call is wrapped in try/catch with honest
 * inline copy (lib/errorCopy), and the whole step body is wrapped in a small
 * error boundary so a thrown render error shows a message and a way out, never a
 * blank renderer.
 *
 * It reuses the proven onboarding-done flag from FirstWin (firstWinShouldShow /
 * markFirstWinDone) so the "done" state stays single-sourced. Navigation to
 * other surfaces uses the app-wide ghost:navigate signal, so this file never
 * needs to edit App.tsx beyond the one swap of which component renders.
 *
 * House style: no em dashes. Cormorant headings (>=28px), Geist body, Geist
 * Mono for eyebrows/receipts. Ochre is reserved for the one small trust note.
 */

import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  IconArrowRight,
  IconArrowLeft,
  IconCheck,
  IconFolder,
  IconPlus,
  IconX,
  IconShieldLock,
  IconShieldCheck,
  IconSparkles,
  IconUsersGroup,
  IconBrain,
  IconPlayerPlayFilled,
  IconAlertTriangle,
} from "@tabler/icons-react";

import { markFirstWinDone } from "./FirstWin";
import {
  ONBOARDING_VIBES,
  proposeTeam,
  buildAuthHeaders,
  workContextToMemory,
  identitySummary,
  commitWorkflow,
  MAX_WORKFLOWS,
  type Workflow,
  type ProposedRole,
} from "./onboardingLogic";
import { useContextScan } from "../../hooks/useContextScan";
import { useWorkforce } from "../../hooks/useWorkforce";
import { useTheme } from "../../providers/useTheme";
import { identityStore } from "../../lib/identity/store";
import { getPersonality } from "../../lib/identity/personalities";
import { mergeIdentityIntoPersona } from "../../lib/identity/persona";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { friendlyError } from "../../lib/errorCopy";
import { supabase } from "../../supabase";
import type { ThemeId } from "../../lib/themes/presets";

// ── shared auth token getter (real session, else dev-token fallback) ─────────

const getSessionToken = async (): Promise<string | null> => {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
};

// ── tiny shared label ────────────────────────────────────────────────────────

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 10,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        color: "var(--ink-3)",
        marginBottom: 10,
      }}
    >
      {children}
    </div>
  );
}

function StepHeading({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div>
      <h1
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 300,
          fontSize: 33,
          lineHeight: 1.1,
          letterSpacing: "-0.012em",
          color: "var(--ink)",
          margin: 0,
        }}
      >
        {title}
      </h1>
      <p
        style={{
          fontFamily: "var(--font-ui)",
          fontSize: 14,
          color: "var(--ink-2)",
          lineHeight: 1.6,
          marginTop: 12,
          marginBottom: 0,
        }}
      >
        {blurb}
      </p>
    </div>
  );
}

/** Inline, calm error line. Never a blank space, never a raw code. */
function InlineNote({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "error";
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      style={{
        padding: "10px 13px",
        background: tone === "error" ? "color-mix(in srgb, var(--error) 6%, var(--surface))" : "var(--bg-2)",
        border: `0.5px solid ${tone === "error" ? "color-mix(in srgb, var(--error) 38%, transparent)" : "var(--border-2)"}`,
        borderRadius: "var(--r-card)",
        fontFamily: "var(--font-ui)",
        fontSize: 12.5,
        color: "var(--ink-2)",
        lineHeight: 1.5,
      }}
    >
      {children}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Step 1 - Identity
// ════════════════════════════════════════════════════════════════════════════

interface IdentityState {
  name: string;
  personalityId: string;
  themeId: ThemeId;
}

function IdentityStep({
  value,
  onChange,
  onApplyTheme,
}: {
  value: IdentityState;
  onChange: (patch: Partial<IdentityState>) => void;
  onApplyTheme: (id: ThemeId) => void;
}) {
  return (
    <>
      <div>
        <Eyebrow>Step 1 of 4 · Your workforce</Eyebrow>
        <StepHeading
          title="Let's set up your workforce."
          blurb="Vance builds and runs a team of agents that is tailored to you. Start by giving it a name and a way of working."
        />
      </div>

      {/* Name */}
      <div>
        <label
          htmlFor="vance-onboard-name"
          style={{ display: "block", fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink-2)", fontWeight: 500, marginBottom: 7 }}
        >
          Name your assistant
        </label>
        <input
          id="vance-onboard-name"
          className="v-input"
          value={value.name}
          maxLength={40}
          placeholder="Vance"
          onChange={(e) => onChange({ name: e.target.value })}
          autoFocus
          style={{ width: "100%" }}
        />
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", marginTop: 6 }}>
          You can change this later in Personalize.
        </div>
      </div>

      {/* Vibe */}
      <div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink-2)", fontWeight: 500, marginBottom: 9 }}>
          Pick a vibe
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
          {ONBOARDING_VIBES.map((v) => {
            const active = value.personalityId === v.personalityId;
            return (
              <button
                key={v.personalityId}
                type="button"
                className="v-focus"
                aria-pressed={active}
                onClick={() => {
                  onChange({ personalityId: v.personalityId, themeId: v.themeId as ThemeId });
                  onApplyTheme(v.themeId as ThemeId);
                }}
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  padding: "11px 13px",
                  borderRadius: "var(--r-card)",
                  background: active ? "var(--bg-3)" : "var(--surface)",
                  border: active ? "1px solid var(--ink-4)" : "0.5px solid var(--border)",
                  transition: "border-color var(--dur-1) var(--ease), background var(--dur-1) var(--ease)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4 }}>
                  <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, fontWeight: 500, color: "var(--ink)" }}>{v.label}</span>
                  {active && <IconCheck size={13} stroke={2.4} style={{ color: "var(--ink-2)" }} />}
                </div>
                <div style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.45 }}>{v.blurb}</div>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Step 2 - Context (folders scan + describe your work)
// ════════════════════════════════════════════════════════════════════════════

/** Probe for a native folder picker (preload bridge), like ImportView does. */
type FolderPicker = () => Promise<string | null>;
function getFolderPicker(): FolderPicker | null {
  if (typeof window === "undefined") return null;
  const api = (window as unknown as {
    electronAPI?: { dialog?: { openFolder?: FolderPicker }; fs?: { chooseFolder?: FolderPicker } };
  }).electronAPI;
  const fn = api?.dialog?.openFolder ?? api?.fs?.chooseFolder;
  return typeof fn === "function" ? fn : null;
}

function ContextStep({
  workText,
  onWorkText,
  savedWork,
  savingWork,
  workError,
  onSaveWork,
}: {
  workText: string;
  onWorkText: (v: string) => void;
  savedWork: boolean;
  savingWork: boolean;
  workError: string | null;
  onSaveWork: () => void;
}) {
  const ctx = useContextScan();
  const [folders, setFolders] = useState<string[]>([]);
  const [folderInput, setFolderInput] = useState("");
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const picker = useMemo(() => getFolderPicker(), []);

  const addFolder = useCallback((p: string) => {
    const trimmed = p.trim();
    if (!trimmed) return;
    setFolders((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
  }, []);

  const removeFolder = useCallback((p: string) => {
    setFolders((prev) => prev.filter((x) => x !== p));
  }, []);

  const browse = useCallback(async () => {
    if (!picker) return;
    try {
      const chosen = await picker();
      if (chosen) addFolder(chosen);
    } catch {
      /* user cancelled or bridge unavailable; manual entry still works */
    }
  }, [picker, addFolder]);

  const runScan = useCallback(async () => {
    setScanResult(null);
    setScanError(null);
    if (folders.length === 0) {
      setScanError("Add at least one folder, then scan.");
      return;
    }
    try {
      // mode=folders only touches what is listed; secrets and deny-list paths
      // are skipped by the backend.
      const result = await ctx.scan({ scope: "folders", folders });
      if (result.ok) {
        const n = result.indexed ?? result.scanned ?? 0;
        setScanResult(`Indexed ${n} item${n === 1 ? "" : "s"}. Secrets and denied paths were skipped.`);
      } else if (result.status === "not_configured") {
        setScanError("Scanning is not wired on this build yet. You can still describe your work below.");
      } else if (result.status === "needs_model") {
        setScanError("Indexing needs a model. Add a model key in Settings, or just describe your work below.");
      } else if (result.detail) {
        setScanError(result.detail);
      } else {
        setScanError("That scan did not complete. You can still describe your work below.");
      }
    } catch (e) {
      setScanError(friendlyError(e, "context"));
    }
  }, [ctx, folders]);

  return (
    <>
      <div>
        <Eyebrow>Step 2 of 4 · Get to know you</Eyebrow>
        <StepHeading
          title="Give Vance your context."
          blurb="The more Vance knows about your work, the more it can do for you. Both of these are optional, and both stay on your machine."
        />
      </div>

      {/* Path A: folder scan */}
      <div className="v-card" style={{ padding: "15px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span aria-hidden style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, background: "var(--bg-2)", border: "0.5px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-2)" }}>
            <IconFolder size={16} stroke={1.6} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13.5, fontWeight: 500, color: "var(--ink)" }}>Point at a folder to index</div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.45 }}>
              Only the folders you list are read. Secrets and the deny-list are always skipped.
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            value={folderInput}
            onChange={(e) => setFolderInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { addFolder(folderInput); setFolderInput(""); } }}
            placeholder="C:\\Users\\you\\Documents"
            spellCheck={false}
            disabled={!ctx.available}
            className="v-focus"
            style={{
              flex: 1, minWidth: 200,
              fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink)",
              background: "var(--surface)", border: "0.5px solid var(--border-2)",
              borderRadius: "var(--r-control)", padding: "9px 12px", outline: "none",
            }}
          />
          {picker ? (
            <button className="v-btn v-btn--ghost v-focus" onClick={() => void browse()} disabled={!ctx.available} style={{ fontSize: 12.5 }}>
              <IconFolder size={15} stroke={1.7} /> Browse
            </button>
          ) : (
            <button
              className="v-btn v-btn--ghost v-focus"
              onClick={() => { addFolder(folderInput); setFolderInput(""); }}
              disabled={!ctx.available || !folderInput.trim()}
              style={{ fontSize: 12.5 }}
            >
              <IconPlus size={15} stroke={1.7} /> Add
            </button>
          )}
        </div>

        {folders.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {folders.map((p) => (
              <div key={p} style={{ display: "flex", alignItems: "center", gap: 9, padding: "6px 9px", borderRadius: "var(--r-control)", background: "var(--bg-2)", border: "0.5px solid var(--border)" }}>
                <IconFolder size={13} stroke={1.5} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
                <span style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)", wordBreak: "break-all" }}>{p}</span>
                <button onClick={() => removeFolder(p)} className="v-focus" aria-label={`Remove ${p}`} style={{ flexShrink: 0, background: "none", border: "none", cursor: "pointer", color: "var(--ink-3)", display: "flex", padding: 2 }}>
                  <IconX size={13} stroke={1.75} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Deny-list visibility: show the boundary, do not hide it. */}
        {ctx.denyList.length > 0 && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", lineHeight: 1.45 }}>
            <IconShieldLock size={13} stroke={1.5} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Always skipped: {ctx.denyList.slice(0, 4).join(", ")}{ctx.denyList.length > 4 ? `, and ${ctx.denyList.length - 4} more` : ""}.</span>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button className="v-btn v-btn--subtle v-focus" onClick={() => void runScan()} disabled={!ctx.available || ctx.scanning || folders.length === 0}>
            {ctx.scanning ? "Indexing…" : "Index these folders"}
          </button>
          {!ctx.available && (
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)" }}>Not available on this build.</span>
          )}
        </div>

        {scanResult && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--success)" }}>
            <IconCheck size={14} stroke={2.2} /> {scanResult}
          </div>
        )}
        {scanError && <InlineNote tone="error">{scanError}</InlineNote>}
      </div>

      {/* Path B: describe your work */}
      <div className="v-card" style={{ padding: "15px 16px", display: "flex", flexDirection: "column", gap: 11 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span aria-hidden style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, background: "var(--bg-2)", border: "0.5px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-2)" }}>
            <IconBrain size={16} stroke={1.6} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13.5, fontWeight: 500, color: "var(--ink)" }}>Tell Vance about your work</div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.45 }}>
              A sentence or two. What you do, what tools you live in, what you want off your plate.
            </div>
          </div>
        </div>

        <textarea
          value={workText}
          onChange={(e) => onWorkText(e.target.value)}
          placeholder="e.g. I run a small design studio. I live in Figma and Gmail. I want help triaging email and drafting client updates."
          rows={3}
          className="v-focus"
          style={{
            width: "100%", resize: "vertical", minHeight: 64,
            fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", lineHeight: 1.5,
            background: "var(--surface)", border: "0.5px solid var(--border-2)",
            borderRadius: "var(--r-control)", padding: "10px 12px", outline: "none",
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button className="v-btn v-btn--subtle v-focus" onClick={onSaveWork} disabled={savingWork || !workText.trim() || savedWork}>
            {savingWork ? "Saving…" : savedWork ? "Saved to memory" : "Save to memory"}
          </button>
          {savedWork && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--success)" }}>
              <IconCheck size={14} stroke={2.2} /> Vance will remember this.
            </span>
          )}
        </div>
        {workError && <InlineNote tone="error">{workError}</InlineNote>}
      </div>
    </>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Step 3 - Workflows + proposed team
// ════════════════════════════════════════════════════════════════════════════

function TeamPreview({ roles }: { roles: ProposedRole[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {roles.map((r, i) => (
        <div key={`${r.role}-${i}`} style={{ display: "flex", alignItems: "flex-start", gap: 11, padding: "9px 11px", background: "var(--bg)", border: "0.5px solid var(--border)", borderRadius: "var(--r-card)" }}>
          <span aria-hidden style={{ width: 26, height: 26, flexShrink: 0, borderRadius: 7, background: "var(--bg-2)", border: "0.5px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)", textTransform: "uppercase" }}>
            {r.title.slice(0, 1)}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, fontWeight: 500, color: "var(--ink)" }}>{r.title}</div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.45 }}>{r.goal}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function WorkflowsStep({
  workflows,
  onChange,
  input,
  onInput,
  onCommit,
}: {
  workflows: Workflow[];
  onChange: (next: Workflow[]) => void;
  /** Draft text lives in the parent so Next can flush it before advancing. */
  input: string;
  onInput: (v: string) => void;
  /** Commit the current draft using the shared add rules. */
  onCommit: () => void;
}) {
  // The Add button and Enter both flush the draft through the parent's shared
  // commit path, so a typed-but-not-added line is captured exactly once.
  const add = useCallback(() => { onCommit(); }, [onCommit]);

  const remove = useCallback((id: string) => {
    onChange(workflows.filter((w) => w.id !== id));
  }, [workflows, onChange]);

  const firstTeam = useMemo(() => (workflows[0] ? proposeTeam(workflows[0].text) : null), [workflows]);

  return (
    <>
      <div>
        <Eyebrow>Step 3 of 4 · Teach your workflows</Eyebrow>
        <StepHeading
          title="What should Vance run?"
          blurb="Name one to three things you want handled. For the first one, Vance proposes a team built for the job."
        />
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          placeholder="e.g. Triage my inbox every morning"
          maxLength={140}
          disabled={workflows.length >= MAX_WORKFLOWS}
          className="v-input"
          style={{ flex: 1, minWidth: 220 }}
          autoFocus
        />
        <button className="v-btn v-btn--ghost v-focus" onClick={add} disabled={!input.trim() || workflows.length >= MAX_WORKFLOWS} style={{ fontSize: 12.5 }}>
          <IconPlus size={15} stroke={1.7} /> Add
        </button>
      </div>
      {workflows.length >= MAX_WORKFLOWS && (
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)" }}>Three is a good start. You can add more later.</div>
      )}

      {workflows.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
          {workflows.map((w, i) => (
            <div key={w.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: "var(--r-card)", background: "var(--surface)", border: "0.5px solid var(--border)" }}>
              <span aria-hidden style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)", flexShrink: 0 }}>{String(i + 1).padStart(2, "0")}</span>
              <span style={{ flex: 1, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", lineHeight: 1.4 }}>{w.text}</span>
              <button onClick={() => remove(w.id)} className="v-focus" aria-label="Remove workflow" style={{ flexShrink: 0, background: "none", border: "none", cursor: "pointer", color: "var(--ink-3)", display: "flex", padding: 2 }}>
                <IconX size={14} stroke={1.75} />
              </button>
            </div>
          ))}
        </div>
      )}

      {firstTeam && (
        <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <IconUsersGroup size={15} stroke={1.6} style={{ color: "var(--ink-2)" }} />
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, fontWeight: 500, color: "var(--ink-2)" }}>
              Proposed team for "{workflows[0].text.length > 42 ? `${workflows[0].text.slice(0, 42)}…` : workflows[0].text}"
            </span>
          </div>
          <TeamPreview roles={firstTeam} />
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", lineHeight: 1.45 }}>
            This is a preview. Vance confirms the exact team when it builds the run.
          </div>
        </div>
      )}
    </>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Step 4 - Ready + non-blocking first run
// ════════════════════════════════════════════════════════════════════════════

type DispatchState =
  | { kind: "idle" }
  | { kind: "dispatching" }
  | { kind: "running"; objective: string }
  | { kind: "blocked"; reason: string }
  | { kind: "error"; message: string };

function ReadyStep({
  identityLine,
  contextGiven,
  workflows,
  dispatch,
  onDispatch,
  onOpenWork,
}: {
  identityLine: string;
  contextGiven: boolean;
  workflows: Workflow[];
  dispatch: DispatchState;
  onDispatch: (workflowText: string) => void;
  onOpenWork: () => void;
}) {
  const firstTeam = useMemo(() => (workflows[0] ? proposeTeam(workflows[0].text) : null), [workflows]);
  const canDispatch = workflows.length > 0 && dispatch.kind === "idle";

  return (
    <>
      <div>
        <Eyebrow>Step 4 of 4 · Ready</Eyebrow>
        <StepHeading
          title="Your workforce is ready."
          blurb="Here is what Vance learned. You can put it to work now, or dive in and explore."
        />
      </div>

      {/* Recap */}
      <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
        <RecapRow icon={<IconSparkles size={15} stroke={1.6} />} label="Identity" value={identityLine} />
        <RecapRow
          icon={<IconBrain size={15} stroke={1.6} />}
          label="Context"
          value={contextGiven ? "You shared context about your work. Vance will use it." : "No context yet. You can add it any time in Context."}
        />
        <RecapRow
          icon={<IconUsersGroup size={15} stroke={1.6} />}
          label="Workflows"
          value={
            workflows.length === 0
              ? "None yet. You can add workflows any time."
              : workflows.map((w) => w.text).join(" · ")
          }
        />
      </div>

      {firstTeam && workflows[0] && (
        <div className="v-card" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 11 }}>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, fontWeight: 500, color: "var(--ink)" }}>
            First run: {workflows[0].text}
          </div>
          <TeamPreview roles={firstTeam} />

          {/* Honest model note. Ochre is NOT used here; this is informational. */}
          <InlineNote>
            This runs on the free local model, so the first pass is rough. Adding your own model key in Settings sharpens it.
          </InlineNote>

          {dispatch.kind === "idle" && (
            <button className="v-btn v-btn--primary v-btn--lg v-focus" onClick={() => onDispatch(workflows[0].text)} disabled={!canDispatch} style={{ gap: 8 }}>
              <IconPlayerPlayFilled size={14} /> Dispatch the first run
            </button>
          )}
          {dispatch.kind === "dispatching" && (
            <button className="v-btn v-btn--primary v-btn--lg" disabled style={{ gap: 8 }}>Dispatching…</button>
          )}
          {dispatch.kind === "running" && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--success)" }}>
                <IconCheck size={15} stroke={2.2} /> Running in the background.
              </span>
              <button className="v-btn v-btn--ghost v-focus" onClick={onOpenWork} style={{ fontSize: 12.5 }}>
                Open Work <IconArrowRight size={14} stroke={1.7} />
              </button>
            </div>
          )}
          {dispatch.kind === "blocked" && (
            <InlineNote>
              {dispatch.reason} Your workflow is saved either way. You can run it from Agents once a model is ready.
            </InlineNote>
          )}
          {dispatch.kind === "error" && <InlineNote tone="error">{dispatch.message}</InlineNote>}
        </div>
      )}

      {workflows.length === 0 && (
        <InlineNote>
          You did not add a workflow, so there is nothing to dispatch yet. That is fine, you can teach Vance a workflow any time from Agents.
        </InlineNote>
      )}
    </>
  );
}

function RecapRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div style={{ display: "flex", gap: 11, alignItems: "flex-start", padding: "10px 12px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: "var(--r-card)" }}>
      <span aria-hidden style={{ width: 28, height: 28, flexShrink: 0, borderRadius: 8, background: "var(--bg-2)", border: "0.5px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-2)" }}>
        {icon}
      </span>
      <div style={{ minWidth: 0, flex: 1, paddingTop: 1 }}>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 3 }}>{label}</div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink)", lineHeight: 1.5, wordBreak: "break-word" }}>{value}</div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Error boundary - a thrown render error never shows a blank renderer.
// ════════════════════════════════════════════════════════════════════════════

class OnboardingErrorBoundary extends Component<
  { onFinish: () => void; children: ReactNode },
  { failed: boolean }
> {
  constructor(props: { onFinish: () => void; children: ReactNode }) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // Keep the renderer alive and leave a breadcrumb for debugging.
    try { console.error("[onboarding] step crashed:", error); } catch { /* noop */ }
  }

  render() {
    if (this.state.failed) {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span aria-hidden style={{ width: 30, height: 30, borderRadius: 8, background: "var(--bg-2)", border: "0.5px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-2)" }}>
              <IconAlertTriangle size={16} stroke={1.7} />
            </span>
            <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 28, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>
              Setup hit a snag.
            </h1>
          </div>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 13.5, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
            Something went wrong on this step, but nothing is broken. You can head into Vance and everything you set is saved.
          </p>
          <button className="v-btn v-btn--primary v-btn--lg" onClick={this.props.onFinish}>
            Continue to Vance
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Main component
// ════════════════════════════════════════════════════════════════════════════

interface Props {
  onDismiss: () => void;
}

const TOTAL_STEPS = 4;

export function WorkforceOnboarding({ onDismiss }: Props) {
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const { setActiveTheme } = useTheme();
  const workforce = useWorkforce();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Step 1 - identity. Seed from whatever is already stored so re-runs are calm.
  const initialIdentity = (() => {
    try {
      const id = identityStore.get();
      return { name: id.name, personalityId: id.personalityId, themeId: id.themeId };
    } catch {
      return { name: "", personalityId: "vance", themeId: "vance" as ThemeId };
    }
  })();
  const [identity, setIdentity] = useState<IdentityState>(initialIdentity);

  // Step 2 - context.
  const [workText, setWorkText] = useState("");
  const [savedWork, setSavedWork] = useState(false);
  const [savingWork, setSavingWork] = useState(false);
  const [workError, setWorkError] = useState<string | null>(null);

  // Step 3 - workflows. The draft line is held HERE (not inside WorkflowsStep)
  // so that advancing with Next can flush a typed-but-not-added workflow.
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowDraft, setWorkflowDraft] = useState("");

  // Shared commit path for both the "+ Add" button and the Next handler. Reuses
  // the same rules (normalize, cap, de-dupe) and only clears the draft on a real
  // add, so multiple workflows still add cleanly.
  const commitWorkflowDraft = useCallback(() => {
    let added = false;
    setWorkflows((prev) => {
      const result = commitWorkflow(prev, workflowDraft);
      added = result.added;
      return result.next;
    });
    if (added) setWorkflowDraft("");
  }, [workflowDraft]);

  // Step 4 - dispatch.
  const [dispatch, setDispatch] = useState<DispatchState>({ kind: "idle" });

  // ── persist identity (local store + best-effort persona write) ──────────────
  const persistIdentity = useCallback(async () => {
    try {
      identityStore.set({
        name: identity.name.trim(),
        personalityId: identity.personalityId,
        themeId: identity.themeId,
      });
    } catch { /* localStorage unavailable; non-fatal */ }

    // Best-effort: weave the identity into PERSONA.md so the model adopts the
    // name/voice. Never block onboarding on this network call.
    try {
      const token = await getSessionToken();
      if (!token) return; // dev-token cannot read a real profile; skip silently
      const personality = getPersonality(identity.personalityId);
      const tone = (() => { try { return identityStore.get().tone; } catch { return "balanced" as const; } })();
      const { ghostApi } = await import("../../api/client");
      const profile = await ghostApi.getProfile(token);
      const nextPersona = mergeIdentityIntoPersona(profile.persona_md ?? "", identity.name, personality, tone);
      await ghostApi.updatePersona(nextPersona, token);
    } catch {
      /* persona write is a nicety, not a gate; the local store already holds it */
    }
  }, [identity]);

  // ── save "tell me about your work" to memory ────────────────────────────────
  const saveWork = useCallback(async () => {
    const payload = workContextToMemory(workText);
    if (!payload) return;
    setSavingWork(true);
    setWorkError(null);
    try {
      const headers = await buildAuthHeaders(getSessionToken);
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/memory/stage`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      if (!mountedRef.current) return;
      if (res.status === 404) {
        setWorkError("Memory is not wired on this build yet. Your note is kept for this session.");
        setSavedWork(true); // honest: we captured it locally even if not staged
        return;
      }
      if (!res.ok) {
        setWorkError(friendlyError(res.status, "memory"));
        return;
      }
      setSavedWork(true);
    } catch (e) {
      if (mountedRef.current) setWorkError(friendlyError(e, "memory"));
    } finally {
      if (mountedRef.current) setSavingWork(false);
    }
  }, [workText]);

  // ── dispatch the first real run (non-blocking) ──────────────────────────────
  const onDispatch = useCallback(async (objective: string) => {
    setDispatch({ kind: "dispatching" });
    try {
      const team = await workforce.create(objective);
      if (!mountedRef.current) return;
      if (!team) {
        setDispatch({ kind: "blocked", reason: "Vance could not start a team right now." });
        return;
      }
      // Fire the run. We do NOT await UI on its completion; the hook polls and
      // the Work view shows progress. We only read the honest immediate result.
      const result = await workforce.run(team.id);
      if (!mountedRef.current) return;
      if (result.ran || result.team?.status === "running") {
        setDispatch({ kind: "running", objective });
      } else {
        const reason = result.reason ? friendlyError(result.reason, "workforce") : "It needs a model to run.";
        setDispatch({ kind: "blocked", reason });
      }
    } catch (e) {
      if (mountedRef.current) setDispatch({ kind: "error", message: friendlyError(e, "workforce") });
    }
  }, [workforce]);

  const goWork = useCallback(() => {
    try { window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "tasks" } })); } catch { /* noop */ }
  }, []);

  // ── finish ──────────────────────────────────────────────────────────────────
  const finish = useCallback(() => {
    markFirstWinDone();
    onDismiss();
  }, [onDismiss]);

  // ── step advance ──────────────────────────────────────────────────────────
  const next = useCallback(() => {
    // Persist identity when leaving step 1.
    if (step === 0) void persistIdentity();
    // Leaving step 3 (workflows, zero-indexed as 2): flush a typed-but-not-added
    // workflow so the draft is captured instead of silently discarded. Reuses
    // the same add rules as the "+ Add" button.
    if (step === 2) commitWorkflowDraft();
    setStep((s) => (Math.min(TOTAL_STEPS - 1, s + 1) as 0 | 1 | 2 | 3));
  }, [step, persistIdentity, commitWorkflowDraft]);

  const back = useCallback(() => {
    setStep((s) => (Math.max(0, s - 1) as 0 | 1 | 2 | 3));
  }, []);

  const identityLine = useMemo(() => {
    try {
      return identitySummary(identity.name, getPersonality(identity.personalityId), identityStore.get().tone);
    } catch {
      return `${identity.name.trim() || "Vance"} is ready.`;
    }
  }, [identity]);

  const contextGiven = savedWork || (workText.trim().length > 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Set up your workforce"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(22, 24, 28, 0.54)",
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        animation: "ghostFadeIn 200ms ease-out both",
        padding: 24,
      }}
    >
      <div
        className="v-glass-strong v-elevate"
        style={{
          width: "min(560px, calc(100vw - 48px))",
          maxHeight: "calc(100vh - 80px)",
          overflowY: "auto",
          borderRadius: "var(--r-overlay)",
          border: "0.5px solid var(--glass-border)",
          boxShadow: "inset 0 1px 0 var(--glass-hi), var(--shadow-pop)",
          padding: "30px 32px 24px",
          animation: "ghostScaleIn 200ms cubic-bezier(0.16,1,0.3,1) both",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        {/* Progress */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
            <span
              key={i}
              aria-hidden
              style={{
                height: 3,
                flex: i === step ? 2.4 : 1,
                borderRadius: 3,
                background: i <= step ? "var(--ink)" : "var(--border-2)",
                transition: "flex var(--dur-2) var(--ease), background var(--dur-2) var(--ease)",
              }}
            />
          ))}
        </div>

        <OnboardingErrorBoundary onFinish={finish}>
          {step === 0 && (
            <IdentityStep
              value={identity}
              onChange={(patch) => setIdentity((prev) => ({ ...prev, ...patch }))}
              onApplyTheme={(id) => { try { setActiveTheme(id); } catch { /* provider missing in tests */ } }}
            />
          )}
          {step === 1 && (
            <ContextStep
              workText={workText}
              onWorkText={(v) => { setWorkText(v); setSavedWork(false); }}
              savedWork={savedWork}
              savingWork={savingWork}
              workError={workError}
              onSaveWork={() => void saveWork()}
            />
          )}
          {step === 2 && (
            <WorkflowsStep
              workflows={workflows}
              onChange={setWorkflows}
              input={workflowDraft}
              onInput={setWorkflowDraft}
              onCommit={commitWorkflowDraft}
            />
          )}
          {step === 3 && (
            <ReadyStep
              identityLine={identityLine}
              contextGiven={contextGiven}
              workflows={workflows}
              dispatch={dispatch}
              onDispatch={(t) => void onDispatch(t)}
              onOpenWork={() => { goWork(); finish(); }}
            />
          )}
        </OnboardingErrorBoundary>

        {/* Footer nav */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 2 }}>
          {step > 0 ? (
            <button className="v-btn v-btn--ghost" onClick={back} style={{ gap: 7 }}>
              <IconArrowLeft size={15} stroke={1.7} /> Back
            </button>
          ) : (
            <button className="v-btn v-btn--ghost" onClick={finish}>Skip setup</button>
          )}
          <div style={{ flex: 1 }} />
          {step < TOTAL_STEPS - 1 ? (
            <button className="v-btn v-btn--primary v-btn--lg" onClick={next} style={{ gap: 8 }}>
              {step === 0 ? "Continue" : "Next"}
              <IconArrowRight size={15} stroke={1.7} />
            </button>
          ) : (
            <button className="v-btn v-btn--primary v-btn--lg" onClick={finish} style={{ gap: 8 }}>
              {dispatch.kind === "running" ? "Done" : "Start using Vance"}
            </button>
          )}
        </div>

        {/* One small trust line. Ochre reserved for this note only. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontFamily: "var(--font-mono)",
            fontSize: 9.5,
            letterSpacing: "0.05em",
            color: "var(--approval-ink-2)",
            justifyContent: "center",
            marginTop: 2,
          }}
        >
          <IconShieldCheck size={12} stroke={1.6} />
          <span>Local-first. Vance asks before anything risky.</span>
        </div>
      </div>
    </div>
  );
}
