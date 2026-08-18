/**
 * engineLogic — pure, node-testable logic for the engine primitives
 * (YC UI rebuild, plan 2026-07-17). No React, no fetch, no DOM.
 *
 * Honesty rules live here so they are unit-tested: the spend ring renders
 * only when a real budget exists, the kill switch is disabled (never faked)
 * when the backend route is missing, and effort levels are a fixed cycle.
 */

/* ── effort ──────────────────────────────────────────────────────────────── */

export const EFFORT_LEVELS = ["low", "balanced", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export function nextEffort(current: EffortLevel): EffortLevel {
  const i = EFFORT_LEVELS.indexOf(current);
  return EFFORT_LEVELS[(i + 1) % EFFORT_LEVELS.length];
}

/**
 * Wheel stepping for the effort dial (Claude Code style): wheel up raises
 * effort, wheel down lowers it, clamped at the ends (no wrap on scroll).
 */
export function effortFromWheel(current: EffortLevel, deltaY: number): EffortLevel {
  if (deltaY === 0) return current;
  const i = EFFORT_LEVELS.indexOf(current);
  const next = deltaY < 0 ? Math.min(EFFORT_LEVELS.length - 1, i + 1) : Math.max(0, i - 1);
  return EFFORT_LEVELS[next];
}

/* ── spend ring ──────────────────────────────────────────────────────────── */

/**
 * Arc lengths for the header spend ring (SVG stroke-dasharray).
 * Clamped to [0, 1] of the circumference; a missing or zero cap renders an
 * empty ring rather than a made-up fraction.
 */
export function spendRingDash(
  spentUsd: number,
  capUsd: number,
  circumference = 44,
): { dash: number; gap: number } {
  const ratio =
    Number.isFinite(spentUsd) && Number.isFinite(capUsd) && capUsd > 0
      ? Math.min(1, Math.max(0, spentUsd / capUsd))
      : 0;
  const dash = Math.round(ratio * circumference * 100) / 100;
  return { dash, gap: Math.round((circumference - dash) * 100) / 100 };
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return `$${n.toFixed(2)}`;
}

/* ── header status cluster ───────────────────────────────────────────────── */

export interface ClusterSpend {
  monthUsd: number;
  capUsd: number;
  todayUsd?: number | null;
  nextFireLabel?: string | null;
}

export interface ClusterInput {
  sandboxActive: boolean;
  spend: ClusterSpend | null;
  killAvailable: boolean;
  killPaused: boolean;
}

export interface ClusterModel {
  showSandbox: boolean;
  showRing: boolean;
  ringAmount: string;
  ringTooltip: string;
  killDisabled: boolean;
  killTooltip: string;
}

export function clusterModel(input: ClusterInput): ClusterModel {
  const { sandboxActive, spend, killAvailable, killPaused } = input;
  const showRing = spend !== null && Number.isFinite(spend.capUsd) && spend.capUsd > 0;
  const parts: string[] = [];
  if (showRing && spend) {
    parts.push(`July ${formatUsd(spend.monthUsd)} of ${formatUsd(spend.capUsd)}`);
    if (spend.todayUsd !== null && spend.todayUsd !== undefined) {
      parts.push(`today ${formatUsd(spend.todayUsd)}`);
    }
    if (spend.nextFireLabel) parts.push(`next fire ${spend.nextFireLabel}`);
  }
  return {
    showSandbox: sandboxActive,
    showRing,
    ringAmount: showRing && spend ? formatUsd(spend.monthUsd) : "",
    ringTooltip: parts.join(" · "),
    killDisabled: !killAvailable,
    killTooltip: !killAvailable
      ? "Autonomy controls unavailable in this build"
      : killPaused
        ? "Resume all automations"
        : "Pause all automations",
  };
}

/* ── rail ────────────────────────────────────────────────────────────────── */

export interface RailItem {
  key: string;
  label: string;
  view: "home" | "agents" | "tasks" | "automations" | "settings";
}

/** The five YC tabs. Order is demo order; nothing else joins the rail. */
export const RAIL_ITEMS: readonly RailItem[] = [
  { key: "home", label: "Home", view: "home" },
  { key: "agents", label: "Agents", view: "agents" },
  { key: "tasks", label: "Tasks", view: "tasks" },
  { key: "automations", label: "Automations", view: "automations" },
  { key: "settings", label: "Settings", view: "settings" },
] as const;

/* ── governor tray (brief Phase 4) ───────────────────────────────────────── */

/** Wire shape of one autonomy approval (usePendingApprovals). */
export interface TrayAutonomyInput {
  id: string;
  task_id: string;
  kind: string;
  payload: unknown;
  created_at: number; // epoch seconds
}

/** Wire shape of one OpenClaw bridge approval (useBridgeApprovals). */
export interface TrayBridgeInput {
  approvalId: string;
  toolName: string;
  risk: string;
  ageSeconds: number;
}

export interface TrayItem {
  /** Stable render key, unique across both sources. */
  key: string;
  source: "autonomy" | "bridge";
  /** The id the decision endpoint expects. */
  id: string;
  title: string;
  /** Small mono tag: the task id for autonomy holds, the risk for bridge holds. */
  tag: string;
  createdAt: number; // epoch seconds, drives oldest-first order
}

function titleFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  for (const key of ["subject", "title", "to", "path", "name"]) {
    const v = p[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function humanizeKind(kind: string): string {
  const label = kind.replace(/[_.]/g, " ").trim() || "approval";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Merge both approval feeds into one oldest-first list the tray renders.
 * Bridge items carry an age, not a timestamp, so their createdAt is derived
 * from `nowMs`; nothing is invented beyond that arithmetic.
 */
export function buildTrayItems(
  autonomy: readonly TrayAutonomyInput[] | null | undefined,
  bridge: readonly TrayBridgeInput[] | null | undefined,
  nowMs: number,
): TrayItem[] {
  const items: TrayItem[] = [];
  for (const a of autonomy ?? []) {
    const hint = titleFromPayload(a.payload);
    const label = humanizeKind(a.kind);
    items.push({
      key: `autonomy-${a.id}`,
      source: "autonomy",
      id: a.id,
      title: hint ? `${label} · ${hint}` : label,
      tag: a.task_id ? a.task_id.slice(0, 12) : "",
      createdAt: a.created_at,
    });
  }
  for (const b of bridge ?? []) {
    const age = Number.isFinite(b.ageSeconds) ? Math.max(0, b.ageSeconds) : 0;
    items.push({
      key: `bridge-${b.approvalId}`,
      source: "bridge",
      id: b.approvalId,
      title: humanizeKind(b.toolName),
      tag: b.risk ? `${b.risk} risk` : "",
      createdAt: Math.floor(nowMs / 1000) - Math.floor(age),
    });
  }
  return items.sort((x, y) => x.createdAt - y.createdAt);
}

/**
 * Keyboard selection stepper shared by the tray and the Home activity list.
 * No selection (-1): j lands on the first row, k lands on the last. Steps
 * clamp at the ends (no wrap), and an empty list can never hold a selection.
 */
export function moveIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  if (current < 0 || current >= length) return delta >= 0 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, current + delta));
}

/* ── live log tail (brief Phase 4) ───────────────────────────────────────── */

export interface TailLine {
  ts: number; // epoch seconds
  level: string;
  message: string;
}

/** SSE keepalive frames and blank lines are transport noise, not log truth. */
export function isTailNoise(line: { level?: string; message?: string }): boolean {
  const message = (line.message ?? "").trim();
  if (!message) return true;
  return line.level === "debug" && message === "heartbeat";
}

/**
 * Append incoming lines to the tail buffer: noise filtered, order kept,
 * capped from the front so the newest lines always survive.
 */
export function pushTailLines(prev: readonly TailLine[], incoming: readonly TailLine[], cap = 300): TailLine[] {
  const fresh = incoming.filter((l) => !isTailNoise(l));
  if (fresh.length === 0 && prev.length <= cap) return [...prev];
  return [...prev, ...fresh].slice(-cap);
}

/** HH:MM:SS, local time, for mono log timestamps. */
export function tailTimeLabel(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ── receipt panel (brief Phase 5) ───────────────────────────────────────── */

/** Duck-typed view of the wire receipt; every field optional and honest. */
export interface ReceiptLike {
  task_id?: string;
  final_status?: string;
  result_summary?: string;
  evidence?: { verdict?: string };
  actions?: { tools_used?: string[] };
  steps?: Array<{ kind?: string; summary?: string; cost_usd?: number }>;
  usage_real?: { present?: boolean; tokens_in?: number; tokens_out?: number; cost_usd?: number };
  tokens_and_cost?: { total_tokens_estimated?: number; estimated_cost_usd?: number };
}

export interface ReceiptPrintLine {
  key: string;
  label: string;
  value: string;
  /** true when the value is machine-produced (renders mono). */
  mono: boolean;
}

const MAX_PRINT_STEPS = 8;

/**
 * Flatten a real receipt into the ordered lines the panel prints. Absent
 * fields produce no line — the printout never pads with invented values.
 */
export function receiptPrintLines(receipt: ReceiptLike | null | undefined): ReceiptPrintLine[] {
  if (!receipt) return [];
  const lines: ReceiptPrintLine[] = [];
  if (receipt.final_status) {
    lines.push({ key: "status", label: "status", value: receipt.final_status, mono: true });
  }
  if (receipt.evidence?.verdict) {
    lines.push({ key: "verdict", label: "verdict", value: receipt.evidence.verdict, mono: true });
  }
  const steps = Array.isArray(receipt.steps) ? receipt.steps : [];
  steps.slice(0, MAX_PRINT_STEPS).forEach((s, i) => {
    const kind = (s.kind ?? "step").replace(/_/g, " ");
    const cost = typeof s.cost_usd === "number" && s.cost_usd > 0 ? ` · ${formatUsd(s.cost_usd)}` : "";
    lines.push({ key: `step-${i}`, label: kind, value: `${s.summary ?? ""}${cost}`.trim(), mono: false });
  });
  if (steps.length > MAX_PRINT_STEPS) {
    lines.push({
      key: "step-more", label: "…",
      value: `${steps.length - MAX_PRINT_STEPS} more steps in the full receipt`, mono: false,
    });
  }
  const real = receipt.usage_real;
  if (real?.present) {
    const tokens = (real.tokens_in ?? 0) + (real.tokens_out ?? 0);
    if (tokens > 0) lines.push({ key: "tokens", label: "tokens", value: String(tokens), mono: true });
    if (typeof real.cost_usd === "number") {
      lines.push({ key: "cost", label: "cost", value: formatUsd(real.cost_usd), mono: true });
    }
  } else if (receipt.tokens_and_cost) {
    const est = receipt.tokens_and_cost;
    if (typeof est.total_tokens_estimated === "number" && est.total_tokens_estimated > 0) {
      lines.push({ key: "tokens", label: "tokens est", value: String(est.total_tokens_estimated), mono: true });
    }
    if (typeof est.estimated_cost_usd === "number") {
      lines.push({ key: "cost", label: "cost est", value: formatUsd(est.estimated_cost_usd), mono: true });
    }
  }
  const tools = receipt.actions?.tools_used ?? [];
  if (tools.length > 0) {
    lines.push({ key: "tools", label: "tools", value: tools.join(", "), mono: true });
  }
  return lines;
}

/**
 * Deterministic bar widths for the panel's barcode, derived from the task
 * id's characters — a visual encoding of a real id, never random.
 */
export function barcodePattern(taskId: string, bars = 28): number[] {
  const src = taskId || "vance";
  return Array.from({ length: bars }, (_, i) => (src.charCodeAt(i % src.length) % 3) + 1);
}

/** The round-number stamp egg: fires only on genuinely round real values. */
export function isSuspiciouslyRound(costUsd: number | null | undefined, tokens: number | null | undefined): boolean {
  const cents = typeof costUsd === "number" && Number.isFinite(costUsd) ? Math.round(costUsd * 100) : 0;
  if (cents > 0 && cents % 10 === 0) return true;
  const t = typeof tokens === "number" && Number.isFinite(tokens) ? tokens : 0;
  return t > 0 && t % 1000 === 0;
}

/* ── burn meter (brief Phase 5) ──────────────────────────────────────────── */

export type BurnTone = "cool" | "warm" | "capped";

/**
 * Tone for a running row's live burn chip. Red is reserved for the REAL
 * backend budget pause (cost_capped) — never a client-side guess. Amber
 * marks a run past a cent (deviation from the brief's "daily average",
 * which has no backend source yet).
 */
export function burnTone(costUsd: number | null | undefined, rawStatus?: string | null): BurnTone {
  if (rawStatus === "cost_capped") return "capped";
  if (typeof costUsd === "number" && Number.isFinite(costUsd) && costUsd >= 0.01) return "warm";
  return "cool";
}

/* ── seals ───────────────────────────────────────────────────────────────── */

export type SealName = "iris" | "atlas" | "rex" | "echo" | "mira" | "vance";

/** Ring and icon inks per persona, from the App.tsx persona accents. */
export const SEAL_COLORS: Record<SealName, { ring: string; ink: string }> = {
  iris: { ring: "#C8923A", ink: "#A26B19" },
  atlas: { ring: "#5D7A99", ink: "#46617D" },
  rex: { ring: "#4A6E50", ink: "#3A5A40" },
  echo: { ring: "#7C6B9A", ink: "#63537F" },
  mira: { ring: "#993C1D", ink: "#7A3017" },
  vance: { ring: "#16181C", ink: "#16181C" },
};

const SEAL_NAMES = new Set<string>(["iris", "atlas", "rex", "echo", "mira", "vance"]);

/** Map a free-form agent name to a seal, or null when unknown (render nothing fake). */
export function sealForAgentName(name: string | null | undefined): SealName | null {
  if (!name) return null;
  const lower = name.trim().toLowerCase();
  return SEAL_NAMES.has(lower) ? (lower as SealName) : null;
}
