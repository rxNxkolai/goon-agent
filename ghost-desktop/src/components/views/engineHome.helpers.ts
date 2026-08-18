/**
 * engineHome.helpers — pure, node-testable mapping for the dashboard Home
 * (working brief 2026-07-17). Truth rules, enforced here so they are unit
 * tested:
 *   - one state source: a task appears in exactly one place. Tasks under an
 *     approval live in the Governor tray count only, never as list rows.
 *   - the status vocabulary is running / blocked / done / failed. Backlog
 *     (old pending) never renders on Home, so "Now" can never show 4d rows.
 *   - one time system: running and blocked show elapsed, completed today
 *     shows clock time, anything older is not Home's business.
 *   - the greeting names a person, never a domain.
 */
import type { TaskV2 } from "../../hooks/useTasksV2";
import type { NightshiftRun } from "../../hooks/useAutonomy";

/* ── time ────────────────────────────────────────────────────────────────── */

export type GreetingBand = "Morning" | "Afternoon" | "Evening" | "Late";

export function greetingWord(hour: number): GreetingBand {
  if (hour >= 5 && hour < 12) return "Morning";
  if (hour >= 12 && hour < 18) return "Afternoon";
  if (hour >= 18 && hour < 24) return "Evening";
  return "Late";
}

/** Short elapsed age: 42s, 12m, 3h, 2d. */
export function agoLabel(nowMs: number, thenMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** HH:MM from epoch seconds, local time. */
export function clockLabel(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Greet a person, never a domain: prefer an explicit name, else the email
 * stem cut at the first separator ("ada.lovelace" greets as "Ada").
 */
export function displayName(email: string | null | undefined, explicitName?: string | null): string | null {
  const fromMeta = explicitName?.trim();
  if (fromMeta) return fromMeta.split(/\s+/)[0];
  if (!email) return null;
  const stem = email.split("@")[0]?.split(/[._+-]/)[0]?.trim();
  if (!stem) return null;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/* ── model preference (persisted UI default) ─────────────────────────────── */

export const MODEL_TIERS = ["auto", "eco local", "standard cloud"] as const;
export type ModelTierPref = (typeof MODEL_TIERS)[number];

export function nextModelTier(current: ModelTierPref): ModelTierPref {
  const i = MODEL_TIERS.indexOf(current);
  return MODEL_TIERS[(i + 1) % MODEL_TIERS.length];
}

/* ── overnight group (Nightshift, resolved to loop names) ────────────────── */

export interface AwayRow {
  id: string;
  title: string;
  timeLabel: string;
  taskId: string | null;
}

export interface AwayGroup {
  rows: AwayRow[];
  heldCount: number;
  dispatchedCount: number;
}

export function mapAwayRuns(
  runs: NightshiftRun[] | null | undefined,
  loopNames: Record<string, string>,
  limit = 3,
): AwayGroup {
  const list = Array.isArray(runs) ? runs : [];
  const dispatched = list.filter((r) => r.status === "dispatched");
  const held = list.filter((r) =>
    r.status.startsWith("held") || r.status === "paused_killswitch" ||
    r.status === "over_daily_cap" || r.status === "outside_window");
  const rows = dispatched.slice(0, limit).map((r) => ({
    id: r.id,
    title: loopNames[r.source_id] ?? "Unattended run",
    timeLabel: clockLabel(r.ts),
    taskId: r.task_id,
  }));
  return { rows, heldCount: held.length, dispatchedCount: dispatched.length };
}

/** Overnight runs that actually finished: their task completed. */
export function overnightFinished(away: AwayGroup, tasks: TaskV2[] | null | undefined): number {
  const list = Array.isArray(tasks) ? tasks : [];
  const done = new Set(list.filter((t) => t.state === "completed").map((t) => t.id));
  return away.rows.filter((r) => r.taskId !== null && done.has(r.taskId)).length;
}

/* ── approvals ───────────────────────────────────────────────────────────── */

export interface ApprovalLike {
  id: string;
  task_id: string;
  kind: string;
  payload: unknown;
  created_at: number;
}

function payloadHint(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  for (const key of ["subject", "title", "to", "path", "name"]) {
    const v = p[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export function approvalRowTitle(item: ApprovalLike): string {
  const kind = item.kind.replace(/_/g, " ").trim();
  const label = kind.charAt(0).toUpperCase() + kind.slice(1);
  const hint = payloadHint(item.payload);
  return hint ? `${label} · ${hint}` : label;
}

/* ── activity rows (single source of truth) ──────────────────────────────── */

export interface ActivityRow {
  kind: "running" | "blocked" | "done" | "failed";
  id: string;
  taskId: string;
  title: string;
  /** plain-language reason, blocked rows only ("waiting on input") */
  reason?: string;
  /** the backend's own status string, for states the mapping folds
   *  together (the burn meter keys "cost_capped" off this) */
  rawStatus?: string;
  /** one time system: elapsed for running/blocked, clock for done/failed */
  timeLabel: string;
}

const BLOCKED_REASONS: Record<string, string> = {
  waiting_input: "waiting on input",
  waiting_approval: "waiting on approval",
  blocked: "blocked",
  paused: "paused",
  interrupted: "interrupted",
};

export function mapActivityRows(input: {
  tasks: TaskV2[] | null | undefined;
  approvals: ApprovalLike[] | null | undefined;
  nowMs: number;
  doneLimit?: number;
}): { now: ActivityRow[]; today: ActivityRow[]; governorCount: number } {
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  const approvals = Array.isArray(input.approvals) ? input.approvals : [];
  const doneLimit = input.doneLimit ?? 5;

  // One source of truth: anything the Governor holds belongs to the tray,
  // and never doubles as a list row.
  const heldTaskIds = new Set(approvals.map((a) => a.task_id));

  const dayStart = new Date(input.nowMs);
  dayStart.setHours(0, 0, 0, 0);

  const now: ActivityRow[] = [];
  for (const t of tasks) {
    if (heldTaskIds.has(t.id)) continue;
    if (t.state === "running") {
      now.push({
        kind: "running", id: t.id, taskId: t.id,
        title: t.title || "Untitled task",
        rawStatus: t.raw_status,
        timeLabel: agoLabel(input.nowMs, Date.parse(t.created_at) || input.nowMs),
      });
    } else if (t.state in BLOCKED_REASONS) {
      now.push({
        kind: "blocked", id: t.id, taskId: t.id,
        title: t.title || "Untitled task",
        // A budget pause names its real cause, not the generic mapping.
        reason: t.raw_status === "cost_capped" ? "hit its budget" : BLOCKED_REASONS[t.state],
        rawStatus: t.raw_status,
        timeLabel: agoLabel(input.nowMs, Date.parse(t.updated_at || t.created_at) || input.nowMs),
      });
    }
    // pending backlog never renders on Home; the Tasks view owns it.
  }

  const today: ActivityRow[] = tasks
    .filter((t) => {
      if (heldTaskIds.has(t.id)) return false;
      if (t.state !== "completed" && t.state !== "failed") return false;
      const ts = Date.parse(t.updated_at || t.created_at);
      return Number.isFinite(ts) && ts >= dayStart.getTime();
    })
    .sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0))
    .slice(0, doneLimit)
    .map((t) => ({
      kind: t.state === "failed" ? ("failed" as const) : ("done" as const),
      id: t.id,
      taskId: t.id,
      title: t.title || "Untitled task",
      reason: t.state === "failed" ? (t.error || "failed") : undefined,
      timeLabel: clockLabel((Date.parse(t.updated_at) || input.nowMs) / 1000),
    }));

  return { now, today, governorCount: approvals.length };
}
