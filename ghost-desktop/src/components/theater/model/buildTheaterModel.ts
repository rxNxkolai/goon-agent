/**
 * buildTheaterModel — the pure heart of Agent Theater.
 *
 * Folds the five live data sources into one normalized TheaterModel. No React,
 * no fetching, no Date.now() in the hot path (the caller passes `now`), so the
 * whole derivation is deterministic and unit-testable with fixtures.
 *
 * All mapping rules from spec section 5.3 live here.
 */

import type { Agent, AgentActivity } from "../../../types/agents";
import type { ActiveTask } from "../../../hooks/useActiveTasks";
import type { ActivityEntry } from "../../../hooks/useActivityFeed";
import type { ApprovalItem } from "../../../hooks/usePendingApprovals";
import type { LiveWorkflowState } from "../../../hooks/useExecutionStream";
import {
  ACTIVITY_CAP,
  DONE_WINDOW_MS,
  FAIL_WINDOW_MS,
  HANDOFF_KEEP_MS,
  HANDOFF_PULSE_MS,
  HANDOFF_WINDOW_MS,
  RECENCY_TAU_MS,
} from "./constants";
import type {
  ActivityItem,
  ActivityKind,
  AgentEntity,
  AgentLifecycle,
  AgentLink,
  ConnectionState,
  LiveRunSummary,
  TheaterCounts,
  TheaterModel,
} from "./types";

export interface BuildInputs {
  agents: Agent[];
  agentActivity: AgentActivity[];
  defaultAgentId: string | null;
  tasks: ActiveTask[];
  feedEntries: ActivityEntry[];
  feedError: string | null;
  approvals: ApprovalItem[];
  approvalsError: string | null;
  /** Optional live-run enrichment. isConnected gates the offline read. */
  exec?: { isConnected: boolean; state: LiveWorkflowState } | null;
  /** Epoch ms — injected so the function stays pure/deterministic. */
  now: number;
}

// ── small helpers ──────────────────────────────────────────────────────────

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function parseTs(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

const ACTIVE_TASK_STATUSES = new Set(["running", "cancel_requested"]);
const PAUSED_TASK_STATUSES = new Set(["pause_requested", "paused"]);

// Feed errors that mean "the backend is dark" vs "auth/endpoint" (degraded).
const DARK_FEED_ERRORS = new Set(["offline", "timeout", "connect"]);

// AgentActivity.kind -> user-facing copy.
const AGENT_ACTIVITY_COPY: Record<AgentActivity["kind"], string> = {
  task_started: "started a task",
  task_done: "finished a task",
  task_failed: "task failed",
  approval_pending: "is waiting for approval",
  note: "left a note",
};

// ── connection state ───────────────────────────────────────────────────────

function deriveConnection(inputs: BuildInputs): ConnectionState {
  const { tasks, feedError, exec } = inputs;
  const streamConnected = exec?.isConnected === true;
  const feedDark = !!feedError && DARK_FEED_ERRORS.has(feedError);
  const feedDegraded = !!feedError && !feedDark;

  // Offline only when every source is dark. Pure "no work" is NOT offline.
  if (tasks.length === 0 && feedDark && !streamConnected) return "offline";

  // Degraded when a source reports an error/backoff but at least one is live.
  if (feedDegraded || feedDark) return "degraded";

  return "online";
}

// ── live run summary (optional) ────────────────────────────────────────────

function deriveLiveRun(inputs: BuildInputs): LiveRunSummary | null {
  const exec = inputs.exec;
  if (!exec) return null;
  const s = exec.state;
  // Nothing meaningful to show.
  if (s.status === "idle" && s.events.length === 0) return null;
  const requestId = s.currentStep?.request_id ?? s.events[s.events.length - 1]?.request_id ?? "";
  return {
    requestId,
    status: s.status,
    currentStep: s.liveStatus || s.currentStep?.summary || "",
    stepIndex: s.stepIndex,
    totalSteps: s.totalSteps,
    latestScreenshot: s.latestScreenshot || undefined,
  };
}

// ── task binding ───────────────────────────────────────────────────────────

interface TaskBinding {
  task: ActiveTask;
  agentId: string | null;
}

/**
 * Bind each ActiveTask to an agent. Tasks are task-centric and may not carry
 * an agent id, so we walk the binding ladder from spec 5.3.
 */
function bindTasks(inputs: BuildInputs, orchestratorId: string | null): TaskBinding[] {
  const { tasks, agentActivity, agents } = inputs;

  // Most-recent task_started activity per task id. AgentActivity carries no
  // explicit taskId, so we key conservatively: only when the summary text
  // references the task id do we treat it as an explicit binding.
  const startedByTask = new Map<string, { agentId: string; ts: number }>();
  for (const a of agentActivity) {
    if (a.kind !== "task_started") continue;
    const ts = parseTs(a.ts);
    for (const task of tasks) {
      if (!a.summary.includes(task.id)) continue;
      const ref = startedByTask.get(task.id);
      if (!ref || ts > ref.ts) startedByTask.set(task.id, { agentId: a.agent_id, ts });
    }
  }

  return tasks.map((task) => {
    // 2. activity binding: most-recent task_started whose summary names this task.
    const started = startedByTask.get(task.id);
    if (started) return { task, agentId: started.agentId };
    // 3. role binding: an agent whose role string equals the task kind (e.g. a
    // "triage" role). AgentRole and ActiveTaskKind are disjoint unions today, so
    // we compare as plain strings to keep the rule future-proof.
    const kind = String(task.kind);
    const byRole = agents.find((ag) => String(ag.role) === kind && ag.enabled);
    if (byRole) return { task, agentId: byRole.id };
    // 4. fall back to the orchestrator so no running task is invisible.
    return { task, agentId: orchestratorId };
  });
}

// ── lifecycle derivation ───────────────────────────────────────────────────

interface DerivedAgentState {
  lifecycle: AgentLifecycle;
  taskId: string | null;
  taskKind: string | null;
  taskPhase: string | null;
  progress: number | null;
  costUsd: number;
  elapsedS: number;
  pendingApprovalId: string | null;
}

function deriveAgentState(
  agent: Agent,
  boundTask: ActiveTask | null,
  pendingApprovalId: string | null,
  recentDoneAt: number | null,
  recentFailAt: number | null,
  now: number,
): DerivedAgentState {
  const base: DerivedAgentState = {
    lifecycle: "idle",
    taskId: boundTask?.id ?? null,
    taskKind: boundTask?.kind ?? null,
    taskPhase: boundTask?.phase || null,
    progress:
      boundTask && boundTask.total > 0
        ? clamp01(boundTask.reviewed / boundTask.total)
        : boundTask
          ? null
          : null,
    costUsd: boundTask?.costUsd ?? 0,
    elapsedS: boundTask?.elapsedS ?? 0,
    pendingApprovalId,
  };

  // 1. waiting: pending approval, or bound task is paused.
  if (pendingApprovalId || (boundTask && PAUSED_TASK_STATUSES.has(boundTask.status))) {
    base.lifecycle = "waiting";
    return base;
  }
  // 2. working: bound task is running/cancel_requested.
  if (boundTask && ACTIVE_TASK_STATUSES.has(boundTask.status)) {
    base.lifecycle = "working";
    return base;
  }
  // 3. done: a task_done within the window.
  if (recentDoneAt !== null && now - recentDoneAt <= DONE_WINDOW_MS) {
    base.lifecycle = "done";
    return base;
  }
  // 4. failed: a task_failed within the window.
  if (recentFailAt !== null && now - recentFailAt <= FAIL_WINDOW_MS) {
    base.lifecycle = "failed";
    return base;
  }
  // 5. offline: agent disabled.
  if (agent.enabled === false) {
    base.lifecycle = "offline";
    return base;
  }
  // 6. idle.
  return base;
}

// ── activity normalization ─────────────────────────────────────────────────

function normalizeActivity(inputs: BuildInputs): ActivityItem[] {
  const { agentActivity, feedEntries, agents } = inputs;
  const items: ActivityItem[] = [];

  // From AgentActivity rows.
  agentActivity.forEach((a, i) => {
    const kind: ActivityKind = a.kind;
    const title =
      a.kind === "note" ? a.summary : `${agentName(agents, a.agent_id)} ${AGENT_ACTIVITY_COPY[a.kind]}`;
    items.push({
      id: `aa-${a.agent_id}-${a.ts}-${i}`,
      at: parseTs(a.ts),
      kind,
      agentId: a.agent_id,
      toAgentId: null,
      taskId: null,
      title,
      detail: a.kind === "note" ? undefined : a.summary,
    });
  });

  // From the system activity feed (no agent id).
  feedEntries.forEach((e, i) => {
    items.push({
      id: `fe-${e.id || i}`,
      at: parseTs(e.timestamp),
      kind: "system",
      agentId: null,
      toAgentId: null,
      taskId: null,
      title: e.message,
      detail: e.tool_name ?? undefined,
      requestId: e.request_id ?? null,
    });
  });

  // Synthesize handoffs: a task_done immediately followed by a task_started on
  // a DIFFERENT agent, within HANDOFF_WINDOW_MS. Conservative: only adjacent
  // pairs in the agent activity stream.
  const sortedAa = [...agentActivity].sort((x, y) => parseTs(x.ts) - parseTs(y.ts));
  for (let i = 0; i < sortedAa.length - 1; i++) {
    const a = sortedAa[i]!;
    const b = sortedAa[i + 1]!;
    if (a.kind !== "task_done" || b.kind !== "task_started") continue;
    if (a.agent_id === b.agent_id) continue;
    const dt = parseTs(b.ts) - parseTs(a.ts);
    if (dt < 0 || dt > HANDOFF_WINDOW_MS) continue;
    items.push({
      id: `ho-${a.agent_id}-${b.agent_id}-${b.ts}`,
      at: parseTs(b.ts),
      kind: "handoff",
      agentId: a.agent_id,
      toAgentId: b.agent_id,
      taskId: null,
      title: `${agentName(inputs.agents, a.agent_id)} handed off to ${agentName(inputs.agents, b.agent_id)}`,
    });
  }

  items.sort((x, y) => y.at - x.at); // newest first
  return items.slice(0, ACTIVITY_CAP);
}

function agentName(agents: Agent[], id: string): string {
  return agents.find((a) => a.id === id)?.name ?? "An agent";
}

// ── links ──────────────────────────────────────────────────────────────────

function buildLinks(
  agents: AgentEntity[],
  orchestratorId: string | null,
  activity: ActivityItem[],
  now: number,
): AgentLink[] {
  const links: AgentLink[] = [];

  // org links: orchestrator -> each child.
  if (orchestratorId) {
    for (const a of agents) {
      if (a.id === orchestratorId) continue;
      links.push({
        id: `${orchestratorId}->${a.id}`,
        from: orchestratorId,
        to: a.id,
        kind: "org",
        active: false,
      });
    }
  }

  // handoff links: from synthesized handoff activity, kept then pruned.
  for (const item of activity) {
    if (item.kind !== "handoff" || !item.agentId || !item.toAgentId) continue;
    const age = now - item.at;
    if (age > HANDOFF_KEEP_MS) continue; // pruned
    links.push({
      id: `${item.agentId}=>${item.toAgentId}@${item.at}`,
      from: item.agentId,
      to: item.toAgentId,
      kind: "handoff",
      active: age <= HANDOFF_PULSE_MS,
      at: item.at,
    });
  }

  return links;
}

// ── orchestrator selection ─────────────────────────────────────────────────

function pickOrchestrator(agents: Agent[], defaultAgentId: string | null): string | null {
  if (agents.length === 0) return null;
  const pinned = agents.find((a) => a.pinned);
  if (pinned) return pinned.id;
  if (defaultAgentId && agents.some((a) => a.id === defaultAgentId)) return defaultAgentId;
  return agents[0]!.id;
}

// ── main ───────────────────────────────────────────────────────────────────

export function buildTheaterModel(inputs: BuildInputs): TheaterModel {
  const { agents: rawAgents, approvals, defaultAgentId, now } = inputs;

  const connection = deriveConnection(inputs);
  const liveRun = deriveLiveRun(inputs);
  const activity = normalizeActivity(inputs);

  const orchestratorId = pickOrchestrator(rawAgents, defaultAgentId);
  const bindings = bindTasks(inputs, orchestratorId);

  // Index helpers.
  const taskByAgent = new Map<string, ActiveTask>();
  for (const b of bindings) {
    if (b.agentId && !taskByAgent.has(b.agentId)) taskByAgent.set(b.agentId, b.task);
  }
  const approvalByTask = new Map<string, ApprovalItem>();
  for (const ap of approvals) {
    if (!approvalByTask.has(ap.task_id)) approvalByTask.set(ap.task_id, ap);
  }

  // Most-recent done/fail timestamp per agent.
  const lastDone = new Map<string, number>();
  const lastFail = new Map<string, number>();
  const lastEvent = new Map<string, number>();
  for (const a of inputs.agentActivity) {
    const ts = parseTs(a.ts);
    const prevEvent = lastEvent.get(a.agent_id) ?? 0;
    if (ts > prevEvent) lastEvent.set(a.agent_id, ts);
    if (a.kind === "task_done") {
      const prev = lastDone.get(a.agent_id) ?? 0;
      if (ts > prev) lastDone.set(a.agent_id, ts);
    }
    if (a.kind === "task_failed") {
      const prev = lastFail.get(a.agent_id) ?? 0;
      if (ts > prev) lastFail.set(a.agent_id, ts);
    }
  }

  const entities: AgentEntity[] = rawAgents.map((agent) => {
    const boundTask = taskByAgent.get(agent.id) ?? null;
    const approval = boundTask ? approvalByTask.get(boundTask.id) ?? null : null;
    const pendingApprovalId = approval?.id ?? null;

    const derived = deriveAgentState(
      agent,
      boundTask,
      pendingApprovalId,
      lastDone.get(agent.id) ?? null,
      lastFail.get(agent.id) ?? null,
      now,
    );

    const lastEventAt = lastEvent.get(agent.id) ?? 0;
    const age = lastEventAt > 0 ? now - lastEventAt : Infinity;
    const recencyScore = Number.isFinite(age) ? clamp01(Math.exp(-age / RECENCY_TAU_MS)) : 0;

    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      accentHex: agent.accent_hex,
      enabled: agent.enabled !== false,
      pinned: agent.pinned === true,
      autonomyLevel: agent.autonomy_level,
      parentId: orchestratorId && agent.id !== orchestratorId ? orchestratorId : null,
      lastEventAt,
      recencyScore,
      ...derived,
    };
  });

  const links = buildLinks(entities, orchestratorId, activity, now);

  const counts: TheaterCounts = {
    agents: entities.length,
    working: entities.filter((e) => e.lifecycle === "working").length,
    waiting: entities.filter((e) => e.lifecycle === "waiting").length,
    tasksRunning: bindings.filter((b) => ACTIVE_TASK_STATUSES.has(b.task.status)).length,
    approvalsPending: approvals.length,
  };

  // lastUpdateAt = newest of every event we can see; falls back to `now` so an
  // empty-but-online stage does not look stale.
  let lastUpdateAt = 0;
  for (const item of activity) if (item.at > lastUpdateAt) lastUpdateAt = item.at;
  for (const t of lastEvent.values()) if (t > lastUpdateAt) lastUpdateAt = t;
  if (lastUpdateAt === 0) lastUpdateAt = now;

  return {
    agents: entities,
    activity,
    links,
    approvals,
    liveRun,
    connection,
    lastUpdateAt,
    counts,
  };
}
