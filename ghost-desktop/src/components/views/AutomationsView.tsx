/**
 * AutomationsView, the continuous-loops surface.
 *
 * Three calm sections:
 *   (a) Playbooks gallery, the seeded north-star loops as installable cards.
 *       Install shows an honest result: installed paused / dry-run, missing
 *       connectors listed, and "enable + fund a model to run". Connectors are
 *       optional: the browser-use path can drive sites without an API connector.
 *   (b) Triggers, the active watchers / schedules with honest state badges,
 *       pause / resume, and "Run once (sandbox)" that shows the safe result.
 *   (c) Schedules, recurring jobs from the scheduler, reusing its dry-run banner.
 *
 * Honest posture: every loop is sandboxed (no payment, no real sends) and
 * dry-run until the live flag plus a funded model are on. Nothing here claims an
 * action ran if it did not.
 *
 * Endpoints: /api/v3/triggers, /api/v3/playbooks, /api/v3/schedule (via hooks).
 * Owned file. Do not edit App.tsx, src/index.css, or other views.
 */

import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  IconBolt, IconRefresh, IconPlayerPlay, IconPlayerPause, IconKey, IconArrowRight,
  IconShield, IconHandStop, IconSparkles,
} from "@tabler/icons-react";
import { ScrollArea } from "../ui/ScrollArea";
import { useTriggers, type Trigger, type TriggerState, type FireResult } from "../../hooks/useTriggers";
import { usePlaybooks, type Playbook, type InstallResult } from "../../hooks/usePlaybooks";
import { useScheduler, type ScheduleRow } from "../../hooks/useScheduler";
import {
  useAutonomy, buildScopePayload, readScope, SCOPE_ACTIONS, AUTONOMY_MODES,
  type ScopePayload, type UseAutonomyReturn,
} from "../../hooks/useAutonomy";
import { toast } from "../../lib/uiEvents";

/* â”€â”€ navigation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

// Navigate to Settings via the app-wide ghost:navigate signal (App.tsx listens).
// Lets us point the user at the add-a-key step without threading a nav prop.
function goToSettings(): void {
  try {
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } }));
  } catch {
    /* no-window: no-op */
  }
}

/* â”€â”€ main view â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

interface ScopeEditorTarget {
  kind: "schedule" | "trigger";
  id: string;
  name: string;
  scope: ScopePayload | null;
}

export function AutomationsView(): ReactElement {
  const triggers = useTriggers();
  const playbooks = usePlaybooks();
  const scheduler = useScheduler();
  const autonomy = useAutonomy();
  const [scopeTarget, setScopeTarget] = useState<ScopeEditorTarget | null>(null);
  const [seeding, setSeeding] = useState(false);

  const loopsLive = triggers.status?.live_enabled || scheduler.status?.live_enabled || false;

  const handleSeed = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      const r = await autonomy.seedFlagship();
      if (!r) {
        toast("Seeding did not complete. Is the backend reachable?", { type: "error" });
      } else if (r.created.length === 0) {
        toast(`Flagship workflows already present (${r.skipped.length} skipped).`);
      } else {
        toast(`Seeded ${r.created.length} flagship workflow${r.created.length === 1 ? "" : "s"}. Data only, nothing fires until the live flags are on.`, { type: "success" });
      }
      void scheduler.refresh();
      void triggers.refresh();
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveScope = async (target: ScopeEditorTarget, scope: ScopePayload | null) => {
    const ok = target.kind === "schedule"
      ? await autonomy.setScheduleScope(target.id, scope)
      : await autonomy.setTriggerScope(target.id, scope);
    if (ok) {
      toast(scope ? "Governor scope saved." : "Scope removed. Back to the text-only sandbox.", { type: "success" });
      setScopeTarget(null);
      void scheduler.refresh();
      void triggers.refresh();
    } else {
      toast("Saving the scope did not complete. Try again.", { type: "error" });
    }
  };

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <AutomationsStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Automations</span>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button
                className="v-btn v-btn--ghost v-focus"
                disabled={seeding}
                onClick={handleSeed}
                style={{ ...miniBtnStyle, gap: 6 }}
                title="Create the flagship workflows (Morning brief, Overnight research, File janitor). Idempotent."
              >
                <IconSparkles size={13} stroke={1.5} />
                <span>{seeding ? "Seeding..." : "Seed flagship workflows"}</span>
              </button>
              <button
                onClick={() => {
                  void triggers.refresh();
                  void playbooks.refresh();
                  void scheduler.refresh();
                  void autonomy.refresh();
                  toast("Refreshing automationsâ€¦");
                }}
                className="v-icon-btn v-tip v-focus"
                aria-label="Refresh automations"
                data-tip="Refresh automations"
              >
                <span className="v-icon-glyph"><IconRefresh size={15} stroke={1.5} /></span>
              </button>
            </div>
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "18ch",
          }}>
            Loops that watch, plan, and draft for you.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0", maxWidth: "60ch", lineHeight: 1.6 }}>
            Install a Playbook to give Vance a standing job: a source to watch and a plan to run.
            Connectors are optional. The browser path lets Vance drive a site directly when no API connector is set up.
          </p>
        </header>

        {/* Governor: kill switch + Nightshift digest (the trust surface) */}
        <GovernorBar autonomy={autonomy} />

        {/* Honest sandbox banner */}
        <SandboxBanner live={loopsLive} />

        {/* (a) Playbooks gallery */}
        <section style={{ marginBottom: 30 }}>
          <SectionLabel hint="Ready-made automations you can turn on">Playbooks</SectionLabel>
          {!playbooks.available ? (
            <div className="v-empty">
              <div className="v-empty-title">Playbooks aren't connected yet</div>
              <div className="v-empty-body">
                They'll light up in a later release. When they do, ready-made loops appear here, each one installed paused and dry-run.
              </div>
            </div>
          ) : playbooks.loading && playbooks.playbooks.length === 0 ? (
            <div className="v-empty"><div className="v-empty-title">Loading Playbooksâ€¦</div></div>
          ) : playbooks.playbooks.length === 0 ? (
            <div className="v-empty">
              <div className="v-empty-title">No Playbooks yet</div>
              <div className="v-empty-body">There's nothing to install right now. Check back after the next update.</div>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
              {playbooks.playbooks.map((p) => (
                <PlaybookCard
                  key={p.id}
                  playbook={p}
                  onInstall={() => playbooks.install(p.id)}
                  onUninstall={() => playbooks.uninstall(p.id)}
                />
              ))}
            </div>
          )}
        </section>

        {/* (b) Triggers */}
        <section style={{ marginBottom: 30 }}>
          <SectionLabel hint="Events that start a task automatically">Triggers</SectionLabel>
          {triggers.error && (
            <CalmNote>Trigger status isn't available right now. Vance may still be starting, this will fill in once it's reachable.</CalmNote>
          )}
          {triggers.status && triggers.status.available === false ? (
            <div className="v-empty">
              <div className="v-empty-title">Triggers aren't connected yet</div>
              <div className="v-empty-body">
                They'll light up in a later release. When they do, installed Playbooks register their watchers here, and you can pause, resume, or run one once in the sandbox.
              </div>
            </div>
          ) : triggers.loading && triggers.triggers.length === 0 ? (
            <div className="v-empty"><div className="v-empty-title">Loading triggersâ€¦</div></div>
          ) : triggers.triggers.length === 0 ? (
            <div className="v-empty">
              <div className="v-empty-title">No triggers yet</div>
              <div className="v-empty-body">
                Install a Playbook above to create your first watcher. Every trigger starts paused and dry-run, so nothing runs until you say so.
              </div>
            </div>
          ) : (
            <div className="v-card" style={{ overflow: "hidden" }}>
              {triggers.triggers.map((t, idx) => (
                <TriggerRow
                  key={t.id}
                  trigger={t}
                  scope={readScope(t)}
                  last={idx === triggers.triggers.length - 1}
                  onPause={(paused) => triggers.pause(t.id, paused)}
                  onFire={() => triggers.fire(t.id)}
                  onEditScope={() => setScopeTarget({
                    kind: "trigger", id: t.id, name: t.name, scope: readScope(t),
                  })}
                />
              ))}
            </div>
          )}
        </section>

        {/* (c) Schedules */}
        <section style={{ marginBottom: 14 }}>
          <SectionLabel hint="Tasks that run on a set schedule">Schedules</SectionLabel>
          <SchedulerBanner
            dryRunOnly={scheduler.status?.dry_run_only}
            sandbox={scheduler.status?.sandbox}
          />
          {scheduler.error && (
            <CalmNote>Schedule status isn't available right now. Vance may still be starting, this will fill in once it's reachable.</CalmNote>
          )}
          {scheduler.loading && scheduler.schedules.length === 0 ? (
            <div className="v-empty"><div className="v-empty-title">Loading schedulesâ€¦</div></div>
          ) : scheduler.schedules.length === 0 ? (
            <div className="v-empty">
              <div className="v-empty-title">No recurring jobs</div>
              <div className="v-empty-body">
                Scheduled jobs run on a cadence and stay dry-run until the live executor flag is on. None are set up yet.
              </div>
            </div>
          ) : (
            <div className="v-card" style={{ overflow: "hidden" }}>
              {scheduler.schedules.map((s, idx) => (
                <ScheduleRowItem
                  key={s.id}
                  row={s}
                  scope={readScope(s)}
                  last={idx === scheduler.schedules.length - 1}
                  onPause={(paused) => scheduler.pause(s.id, paused)}
                  onRunNow={() => scheduler.runNow(s.id)}
                  onEditScope={() => setScopeTarget({
                    kind: "schedule", id: s.id, name: s.name, scope: readScope(s),
                  })}
                />
              ))}
            </div>
          )}
        </section>

        {scopeTarget && (
          <ScopeEditorModal
            target={scopeTarget}
            onClose={() => setScopeTarget(null)}
            onSave={(scope) => handleSaveScope(scopeTarget, scope)}
          />
        )}
      </div>
    </ScrollArea>
  );
}

/* â”€â”€ Governor bar (kill switch + Nightshift digest) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

const NS_STATUS_LABEL: Record<string, string> = {
  dispatched: "dispatched",
  paused_killswitch: "held (kill switch)",
  over_daily_cap: "held (daily cap)",
  outside_window: "held (outside hours)",
  error: "error",
};

function relTime(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function GovernorBar({ autonomy }: { autonomy: UseAutonomyReturn }) {
  const { status, nightshift, pauseAll, resumeAll } = autonomy;
  const [busy, setBusy] = useState(false);
  if (!status) return null;

  const unavailable = !status.available;
  const paused = status.killswitch.paused;
  const flagOff = status.available && !status.scopes_enabled;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Only claim a state change the backend actually confirmed (the calls
      // return the killswitch read back from disk, or null on failure).
      const ks = paused ? await resumeAll() : await pauseAll("manual");
      if (!ks) {
        toast("That did not go through. Is Vance reachable?", { type: "error" });
      } else if (ks.paused) {
        toast("Nightshift paused. Nothing fires.", { type: "success" });
      } else {
        toast("Nightshift resumed.", { type: "success" });
      }
    } finally { setBusy(false); }
  };

  const runs = nightshift?.runs?.slice(0, 5) ?? [];

  return (
    <div style={{
      marginBottom: 20,
      border: paused ? "1px solid var(--ochre, #b06a2c)" : "0.5px solid var(--border-2)",
      borderRadius: 10,
      background: paused ? "var(--ochre-bg, rgba(176,106,44,0.06))" : "var(--bg-2)",
      overflow: "hidden",
    }}>
      {/* kill switch row */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 16px" }}>
        <span style={{ color: paused ? "var(--ochre, #b06a2c)" : "var(--ink-3)", flexShrink: 0 }}>
          {paused ? <IconHandStop size={17} stroke={1.6} /> : <IconShield size={17} stroke={1.6} />}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 13.5, fontWeight: 500,
            color: paused ? "var(--ochre, #b06a2c)" : "var(--ink)" }}>
            {unavailable
              ? "Governor is not available in this build."
              : paused ? "Nightshift is paused. Nothing fires." : "Governor is watching. Nightshift may run inside its limits."}
          </div>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", marginTop: 2, lineHeight: 1.5 }}>
            {unavailable
              ? "The autonomy route is not wired here, so there is no kill switch to show. Loops stay in the text-only sandbox."
              : paused
                ? `Kill switch on${status.killswitch.reason ? ` (${status.killswitch.reason})` : ""}. Every unattended loop is held until you resume.`
                : flagOff
                  ? "Autonomy scopes are off (flag). Loops stay in the text-only sandbox."
                  : "Every scoped run ends in a receipt or a parked approval. One switch stops them all."}
          </div>
        </div>
        {!unavailable && (
        <button
          className="v-btn v-focus"
          disabled={busy}
          onClick={toggle}
          style={{ ...miniBtnStyle, flexShrink: 0,
            borderColor: paused ? undefined : "var(--ochre, #b06a2c)",
            color: paused ? undefined : "var(--ochre, #b06a2c)" }}
        >
          {busy ? "Working..." : paused ? "Resume Nightshift" : "Pause everything"}
        </button>
        )}
      </div>

      {/* Nightshift digest */}
      {nightshift && (nightshift.count > 0 || nightshift.dispatched_today > 0) && (
        <div style={{ borderTop: "0.5px solid var(--border)", padding: "10px 16px",
          display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.08em",
            textTransform: "uppercase", color: "var(--ink-3)" }}>
            Nightshift Â· {nightshift.dispatched_today} dispatched today
          </span>
          {runs.map((r) => (
            <span key={r.id} style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)" }}>
              {NS_STATUS_LABEL[r.status] ?? r.status} Â· {relTime(r.ts)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* â”€â”€ scope chip â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function ScopeChip({ scope, onEdit }: { scope: ScopePayload | null; onEdit: () => void }) {
  const label = scope
    ? `Governor Â· ${scope.mode.replace(/_/g, " ")} Â· $${scope.max_cost_usd_per_run.toFixed(2)}/run Â· ${scope.max_runs_per_day}/day`
    : "Sandbox: text only";
  return (
    <button
      type="button"
      onClick={onEdit}
      className="v-focus"
      title={scope ? "Edit the Governor scope for this loop" : "Grant a Governor scope so this loop can do real work"}
      style={{
        fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.06em",
        textTransform: "uppercase", padding: "2px 8px", borderRadius: "var(--r-control)",
        border: scope ? "0.5px solid var(--ochre, #b06a2c)" : "0.5px dashed var(--border)",
        color: scope ? "var(--ochre, #b06a2c)" : "var(--ink-3)",
        background: "transparent", cursor: "pointer", whiteSpace: "nowrap",
      }}
    >
      {label}
    </button>
  );
}

/* â”€â”€ scope editor modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function ScopeEditorModal({
  target,
  onClose,
  onSave,
}: {
  target: { kind: "schedule" | "trigger"; id: string; name: string; scope: ScopePayload | null };
  onClose: () => void;
  onSave: (scope: ScopePayload | null) => void | Promise<void>;
}) {
  const init = target.scope;
  const [mode, setMode] = useState<string>(init?.mode ?? "scoped_autonomy");
  const [allow, setAllow] = useState<string[]>(init?.action_allowlist ?? ["summarize", "read"]);
  const [budget, setBudget] = useState<string>(String(init?.max_cost_usd_per_run ?? 0.25));
  const [runs, setRuns] = useState<string>(String(init?.max_runs_per_day ?? 1));
  const [winStart, setWinStart] = useState<string>(init?.window_start_hour != null ? String(init.window_start_hour) : "");
  const [winEnd, setWinEnd] = useState<string>(init?.window_end_hour != null ? String(init.window_end_hour) : "");
  const [tier, setTier] = useState<string>(init?.model_tier ?? "eco_local");
  const [busy, setBusy] = useState(false);

  // High-risk actions (send/post/delete) are only ever honored by the engine
  // in scoped_autonomy or full_autonomy_with_caps. The UI mirrors that truth:
  // the checkboxes are disabled in strict/balanced, and any stale high-risk
  // entry is stripped from the payload on save so it can never be granted
  // under a mode that would ignore it.
  const highRiskAllowed = mode === "scoped_autonomy" || mode === "full_autonomy_with_caps";
  const highRiskIds = SCOPE_ACTIONS.filter((a) => a.highRisk).map((a) => a.id);

  const toggleAction = (id: string) =>
    setAllow((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const save = async (clear: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const effectiveAllow = highRiskAllowed
        ? allow
        : allow.filter((id) => !highRiskIds.includes(id));
      const scope = clear ? null : buildScopePayload({
        mode, action_allowlist: effectiveAllow, max_cost_usd_per_run: budget,
        max_runs_per_day: runs, window_start_hour: winStart, window_end_hour: winEnd,
        model_tier: tier, notify: "meaningful",
      });
      await onSave(scope);
    } finally { setBusy(false); }
  };

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.32)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 24 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="v-card"
        style={{ width: "min(520px, 100%)", maxHeight: "86vh", overflow: "auto", padding: "22px 24px" }}
      >
        <div style={{ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 300, color: "var(--ink)", marginBottom: 4 }}>
          Governor scope
        </div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink-2)", marginBottom: 18, lineHeight: 1.55 }}>
          What <span style={{ color: "var(--ink)" }}>{target.name}</span> may do on its own. Anything outside these limits parks for your approval.
        </div>

        <Field label="Mode">
          <select value={mode} onChange={(e) => setMode(e.target.value)} style={selectStyle}>
            {AUTONOMY_MODES.map((m) => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}
          </select>
        </Field>

        <Field label="Allowed actions">
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {SCOPE_ACTIONS.filter((a) => !a.highRisk).map((a) => (
              <ActionCheck key={a.id} action={a} checked={allow.includes(a.id)} onToggle={() => toggleAction(a.id)} />
            ))}
            <div style={{ marginTop: 8, marginBottom: 2, fontFamily: "var(--font-mono)", fontSize: 9.5,
              letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ochre, #b06a2c)" }}>
              {highRiskAllowed
                ? "High risk · honored only in scoped autonomy or full autonomy with caps"
                : "High risk · switch to scoped autonomy or full autonomy with caps to grant these"}
            </div>
            {SCOPE_ACTIONS.filter((a) => a.highRisk).map((a) => (
              <ActionCheck key={a.id} action={a} checked={highRiskAllowed && allow.includes(a.id)}
                disabled={!highRiskAllowed} onToggle={() => toggleAction(a.id)} />
            ))}
          </div>
        </Field>

        <div style={{ display: "flex", gap: 14 }}>
          <Field label="Budget per run ($)">
            <input type="number" step="0.01" min="0.01" value={budget}
              onChange={(e) => setBudget(e.target.value)} style={inputStyle} />
          </Field>
          <Field label="Runs per day">
            <input type="number" step="1" min="0" value={runs}
              onChange={(e) => setRuns(e.target.value)} style={inputStyle} />
          </Field>
        </div>

        <div style={{ display: "flex", gap: 14 }}>
          <Field label="Window start (hour, optional)">
            <input type="number" step="1" min="0" max="23" value={winStart}
              onChange={(e) => setWinStart(e.target.value)} placeholder="any" style={inputStyle} />
          </Field>
          <Field label="Window end (hour, optional)">
            <input type="number" step="1" min="0" max="23" value={winEnd}
              onChange={(e) => setWinEnd(e.target.value)} placeholder="any" style={inputStyle} />
          </Field>
        </div>

        <Field label="Model">
          <select value={tier} onChange={(e) => setTier(e.target.value)} style={selectStyle}>
            <option value="eco_local">Local (free, on device)</option>
            <option value="standard_cloud">Cloud (your key)</option>
          </select>
        </Field>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 20 }}>
          <button className="v-btn v-btn--ghost v-focus" disabled={busy || !init}
            onClick={() => save(true)} style={btnStyle}>
            Remove scope
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={onClose} style={btnStyle}>
              Cancel
            </button>
            <button className="v-btn v-focus" disabled={busy} onClick={() => save(false)} style={btnStyle}>
              {busy ? "Saving..." : "Save scope"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ActionCheck({ action, checked, onToggle, disabled = false }:
  { action: { id: string; label: string; highRisk: boolean }; checked: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 9, cursor: disabled ? "not-allowed" : "pointer",
      fontFamily: "var(--font-ui)", fontSize: 13, color: disabled ? "var(--ink-4)" : "var(--ink-2)" }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle}
        style={{ accentColor: "var(--ochre, #b06a2c)" }} />
      {action.label}
    </label>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ marginBottom: 14, flex: 1 }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.08em",
        textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 6 }}>
        {label}
      </div>
      {children}
    </div>
  );
}

const selectStyle = {
  width: "100%", padding: "8px 10px", fontFamily: "var(--font-ui)", fontSize: 13,
  color: "var(--ink)", background: "var(--bg-2)", border: "0.5px solid var(--border)",
  borderRadius: "var(--r-control)",
} as const;

const inputStyle = { ...selectStyle } as const;

/* â”€â”€ honest banners â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function SandboxBanner({ live }: { live: boolean }) {
  return (
    <div
      style={{
        marginBottom: 28, padding: "12px 16px",
        border: "0.5px solid var(--border-2)",
        borderRadius: 8, background: "var(--bg-2)",
        display: "flex", alignItems: "flex-start", gap: 12,
      }}
    >
      <span style={{ marginTop: 1, color: "var(--ink-2)", flexShrink: 0 }}>
        <IconBolt size={16} stroke={1.5} />
      </span>
      <div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", fontWeight: 500, marginBottom: 3 }}>
          Loops are sandboxed.
        </div>
        <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: 0, lineHeight: 1.6, maxWidth: "70ch" }}>
          No payment, no real sends, no messaging. Every trigger and schedule is dry-run until the live flag and a funded model are both on.
          {" "}
          {live
            ? "The live flag is on. Real unattended actions still defer to your approval."
            : "Right now they plan and draft only; nothing dispatches without you."}
        </p>
        {!live && (
          <AddKeyLink note="Installing playbooks works now. To run a loop, add a model key." />
        )}
      </div>
    </div>
  );
}

/* â”€â”€ add-key pointer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

// Inline, honest "add a model key" pointer. Playbooks install and dry-run now;
// running a loop needs a funded model. Never a hard gate.
function AddKeyLink({ note }: { note: string }) {
  return (
    <button
      type="button"
      onClick={goToSettings}
      className="v-focus"
      style={{
        display: "inline-flex", alignItems: "center", gap: 8,
        margin: "12px 0 0", padding: "4px 10px",
        background: "var(--bg-2)", border: "0.5px solid var(--border)",
        borderRadius: "var(--r-control)", cursor: "pointer",
        fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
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

function SchedulerBanner({ dryRunOnly, sandbox }: { dryRunOnly?: boolean; sandbox?: string[] }) {
  const guards = sandbox && sandbox.length > 0 ? sandbox : ["payments", "real sends", "messaging"];
  return (
    <div style={{
      marginBottom: 12, padding: "10px 14px",
      border: "0.5px solid var(--border)", borderRadius: 8, background: "var(--bg-2)",
      display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
    }}>
      <span className="v-auto-pill" data-tone="calm">{dryRunOnly === false ? "Live executor" : "Dry-run"}</span>
      <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)" }}>
        Blocked in the sandbox: {guards.join(", ")}.
      </span>
    </div>
  );
}

/* â”€â”€ playbook card â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function PlaybookCard({
  playbook,
  onInstall,
  onUninstall,
}: {
  playbook: Playbook;
  onInstall: () => Promise<InstallResult | null>;
  onUninstall: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InstallResult | null>(null);

  const handleInstall = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onInstall();
      setResult(r);
      if (r?.state === "not_configured") toast("Playbooks aren't connected yet. They'll light up in a later release.");
      else if (r?.installed) toast("Installed, paused, and dry-run. Nothing runs until you enable it.", { type: "success" });
      else toast("That didn't finish installing. Give it a moment and try again.", { type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onUninstall();
      setResult(null);
      toast("Uninstalled.");
    } finally {
      setBusy(false);
    }
  };

  const installed = playbook.installed || !!result?.installed;
  const missing = result?.missing ?? [];

  return (
    <div className="v-card v-auto-card" style={{ display: "flex", flexDirection: "column", padding: "16px 16px 14px", minHeight: 200 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
        <div style={{ fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 300, color: "var(--ink)", lineHeight: 1.25 }}>
          {playbook.title}
        </div>
        {installed && <span className="v-auto-pill" data-tone="ready">Installed</span>}
      </div>

      <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: "0 0 12px", lineHeight: 1.6, flex: 1 }}>
        {playbook.summary}
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 }}>
        <MetaRow label="Watches" value={playbook.watches} />
        <MetaRow label="Boundary" value={playbook.boundary} />
      </div>

      {/* Needs chips */}
      {(playbook.needs?.length ?? 0) > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {playbook.needs.map((n) => (
            <span key={n} className="v-auto-chip">{n}</span>
          ))}
        </div>
      )}

      {/* Connectors-optional note */}
      {playbook.connectors_optional && (
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", marginBottom: 12, lineHeight: 1.5 }}>
          Connectors optional. Vance can use the browser path if none are connected.
        </div>
      )}

      {/* Install / honest result */}
      {result && (
        <div style={{
          fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
          background: "var(--bg-2)", border: "0.5px solid var(--border)",
          borderRadius: 6, padding: "8px 12px", marginBottom: 10, lineHeight: 1.5,
        }}>
          {result.state === "not_configured" ? (
            <>Not configured. The Playbooks service is not wired in this build.</>
          ) : result.state === "needs_model" ? (
            <>Installed paused. Enable the live flag and fund a model to run it.</>
          ) : result.installed ? (
            <>Installed {result.state ? `(${labelState(result.state)})` : "(paused, dry-run)"}. Enable the live flag and fund a model to run it.</>
          ) : (
            <>{result.detail ?? "Install did not complete."}</>
          )}
          {missing.length > 0 && (
            <div style={{ marginTop: 6 }}>
              Missing connectors: {missing.join(", ")}. The browser path still works.
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8 }}>
        {installed ? (
          <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={handleUninstall} style={btnStyle}>
            {busy ? "Working..." : "Uninstall"}
          </button>
        ) : (
          <button className="v-btn v-focus" disabled={busy} onClick={handleInstall} style={btnStyle}>
            {busy ? "Installing..." : "Install"}
          </button>
        )}
      </div>
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
      <span style={{
        fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em",
        textTransform: "uppercase", color: "var(--ink-3)", flexShrink: 0, width: 64,
      }}>
        {label}
      </span>
      <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.4 }}>
        {value}
      </span>
    </div>
  );
}

/* â”€â”€ trigger row â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function TriggerRow({
  trigger,
  scope,
  last,
  onPause,
  onFire,
  onEditScope,
}: {
  trigger: Trigger;
  scope: ScopePayload | null;
  last: boolean;
  onPause: (paused: boolean) => Promise<void>;
  onFire: () => Promise<FireResult | null>;
  onEditScope: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fireResult, setFireResult] = useState<FireResult | null>(null);

  const handlePause = async () => {
    if (busy) return;
    setBusy(true);
    try { await onPause(!trigger.paused); }
    finally { setBusy(false); }
  };

  const handleFire = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onFire();
      setFireResult(r);
      if (r?.status === "not_configured") toast("Triggers aren't connected yet. They'll light up in a later release.");
      else toast(`Ran once in the sandbox: ${labelState(r?.status ?? "dry_run")}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{
      padding: "12px 16px",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 4 }}>
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)" }}>{trigger.name}</span>
            <StateBadge state={trigger.state} />
            <ScopeChip scope={scope} onEdit={onEditScope} />
          </div>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5, maxWidth: "62ch" }}>
            Watches {trigger.watches}. {trigger.boundary}
          </div>
          {(trigger.needs?.length ?? 0) > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 7 }}>
              {trigger.needs.map((n) => <span key={n} className="v-auto-chip">{n}</span>)}
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 7, flexShrink: 0 }}>
          <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={handlePause} style={miniBtnStyle} title={trigger.paused ? "Resume" : "Pause"}>
            {trigger.paused ? <IconPlayerPlay size={13} stroke={1.5} /> : <IconPlayerPause size={13} stroke={1.5} />}
            <span style={{ marginLeft: 5 }}>{trigger.paused ? "Resume" : "Pause"}</span>
          </button>
          <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={handleFire} style={miniBtnStyle}>
            {busy ? "Running..." : "Run once (sandbox)"}
          </button>
        </div>
      </div>

      {fireResult && (
        <div style={{
          fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
          background: "var(--bg-2)", border: "0.5px solid var(--border)",
          borderRadius: 6, padding: "8px 12px", marginTop: 10, lineHeight: 1.5,
        }}>
          <span style={{ fontWeight: 500, color: "var(--ink)" }}>Sandbox result: {labelState(fireResult.status ?? "dry_run")}.</span>{" "}
          {fireResult.status === "not_configured"
            ? "The triggers service is not wired in this build."
            : fireResult.executed === false || fireResult.status === "dry_run"
              ? "This was a dry-run. No real action was dispatched."
              : fireResult.detail ?? "Planned only. No real action was dispatched."}
          {fireResult.plan && fireResult.plan.length > 0 && (
            <ol style={{ margin: "7px 0 0", paddingLeft: 18, color: "var(--ink-3)" }}>
              {fireResult.plan.map((step, i) => <li key={i} style={{ marginBottom: 2 }}>{step}</li>)}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

/* â”€â”€ schedule row (reuses scheduler hook) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function ScheduleRowItem({
  row,
  scope,
  last,
  onPause,
  onRunNow,
  onEditScope,
}: {
  row: ScheduleRow;
  scope: ScopePayload | null;
  last: boolean;
  onPause: (paused: boolean) => Promise<void>;
  onRunNow: () => Promise<{ status?: string; executed?: boolean; detail?: string } | null>;
  onEditScope: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [runResult, setRunResult] = useState<{ status?: string; executed?: boolean; detail?: string } | null>(null);

  const handlePause = async () => {
    if (busy) return;
    setBusy(true);
    try { await onPause(!row.paused); }
    finally { setBusy(false); }
  };

  const handleRun = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await onRunNow();
      setRunResult(r);
      toast(`Ran once in the sandbox: ${labelState(r?.status ?? "dry_run")}.`);
    } finally {
      setBusy(false);
    }
  };

  const state: TriggerState = row.paused ? "paused" : row.state === "done" ? "dry_run" : "active";

  return (
    <div style={{
      padding: "12px 16px",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 4 }}>
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)" }}>{row.name}</span>
            <StateBadge state={state} />
            <span className="v-auto-pill" data-tone="calm">{row.every}</span>
            <ScopeChip scope={scope} onEdit={onEditScope} />
          </div>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5, maxWidth: "62ch" }}>
            {row.prompt}
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)", marginTop: 5, letterSpacing: "0.04em" }}>
            {row.run_count} run{row.run_count === 1 ? "" : "s"}
            {row.last_run_status ? ` Â· last: ${row.last_run_status}` : ""}
            {row.due_in_s > 0 ? ` Â· due in ${formatDue(row.due_in_s)}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 7, flexShrink: 0 }}>
          <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={handlePause} style={miniBtnStyle} title={row.paused ? "Resume" : "Pause"}>
            {row.paused ? <IconPlayerPlay size={13} stroke={1.5} /> : <IconPlayerPause size={13} stroke={1.5} />}
            <span style={{ marginLeft: 5 }}>{row.paused ? "Resume" : "Pause"}</span>
          </button>
          <button className="v-btn v-btn--ghost v-focus" disabled={busy} onClick={handleRun} style={miniBtnStyle}>
            {busy ? "Running..." : "Run once (sandbox)"}
          </button>
        </div>
      </div>

      {runResult && (
        <div style={{
          fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
          background: "var(--bg-2)", border: "0.5px solid var(--border)",
          borderRadius: 6, padding: "8px 12px", marginTop: 10, lineHeight: 1.5,
        }}>
          <span style={{ fontWeight: 500, color: "var(--ink)" }}>Sandbox result: {labelState(runResult.status ?? "dry_run")}.</span>{" "}
          {runResult.executed === false || runResult.status === "dry_run"
            ? "This was a dry-run. No real action was dispatched."
            : runResult.detail ?? "Planned only. No real action was dispatched."}
        </div>
      )}
    </div>
  );
}

const STATE_META: Record<TriggerState, { label: string; tone: string }> = {
  active: { label: "Active", tone: "ready" },
  paused: { label: "Paused", tone: "calm" },
  dry_run: { label: "Dry-run", tone: "calm" },
  sandbox: { label: "Sandbox", tone: "calm" },
  needs_model: { label: "Needs a funded model", tone: "warn" },
  not_configured: { label: "Not configured", tone: "warn" },
};

function StateBadge({ state }: { state: TriggerState }) {
  const meta = STATE_META[state] ?? STATE_META.dry_run;
  return <span className="v-auto-pill" data-tone={meta.tone}>{meta.label}</span>;
}

function labelState(state: string): string {
  return STATE_META[state as TriggerState]?.label ?? state.replace(/_/g, " ");
}

/* â”€â”€ helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function formatDue(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

const btnStyle = {
  fontSize: 12, padding: "6px 14px",
  borderRadius: "var(--r-control)", fontFamily: "var(--font-ui)",
  transition: "opacity var(--dur-1) var(--ease)",
} as const;

const miniBtnStyle = {
  fontSize: 11.5, padding: "5px 11px",
  borderRadius: "var(--r-control)", fontFamily: "var(--font-ui)",
  display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" as const,
  transition: "opacity var(--dur-1) var(--ease)",
} as const;

/* â”€â”€ layout helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function SectionLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "0 2px 11px" }}>
      <span className="v-section-label">{children}</span>
      {hint && (
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-4)" }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function CalmNote({ children }: { children: ReactNode }) {
  return (
    <div style={{
      marginBottom: 14, padding: "12px 16px",
      border: "0.5px solid var(--border-2)",
      borderRadius: 8, background: "var(--bg-2)",
      fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)",
    }}>
      {children}
    </div>
  );
}

/* â”€â”€ scoped styles â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function AutomationsStyles() {
  return (
    <style>{`
      .v-auto-card { transition: border-color var(--dur-1) var(--ease), background var(--dur-1) var(--ease); }
      .v-auto-card:hover { border-color: var(--border-2, var(--border)); }
      .v-auto-pill {
        font-family: var(--font-mono); font-size: 9.5px; letter-spacing: 0.1em;
        text-transform: uppercase; padding: 2px 7px; border-radius: var(--r-control);
        border: 0.5px solid var(--border); color: var(--ink-3); background: var(--bg-2);
        white-space: nowrap;
      }
      .v-auto-pill[data-tone="ready"] { color: var(--success); border-color: var(--success); }
      .v-auto-pill[data-tone="warn"]  { color: var(--approval-ink-2, var(--ink-2)); border-color: var(--approval, var(--ink-4)); }
      .v-auto-pill[data-tone="calm"]  { color: var(--ink-3); }
      .v-auto-chip {
        font-family: var(--font-ui); font-size: 11px; color: var(--ink-2);
        padding: 2px 9px; border-radius: 999px; background: var(--bg-2);
        border: 0.5px solid var(--border);
      }
    `}</style>
  );
}
