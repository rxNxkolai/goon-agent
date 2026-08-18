/**
 * Agent Theater — normalized model types.
 *
 * Every world renders this single shape, so worlds are interchangeable. The
 * five live hooks (roster, active tasks, activity feed, execution stream,
 * pending approvals) are folded into a TheaterModel by buildTheaterModel().
 */

import type { ApprovalItem } from "../../../hooks/usePendingApprovals";

export type AgentLifecycle =
  | "idle" // enabled, no current task
  | "working" // bound to a running ActiveTask
  | "waiting" // has a pending approval, or task pause_requested/paused
  | "done" // recently completed a task (decays after a window)
  | "failed" // recently failed (decays)
  | "offline"; // agent disabled, or backend dark

export interface AgentEntity {
  id: string; // Agent.id
  name: string; // Agent.name
  role: string; // Agent.role (drives clustering)
  accentHex: string; // Agent.accent_hex (tint for the body)
  enabled: boolean;
  pinned: boolean;
  lifecycle: AgentLifecycle; // derived, the single source of truth for visuals
  autonomyLevel?: string; // Agent.autonomy_level (badge/orbit radius hint)
  parentId: string | null; // orchestrator id for sub-agents; null = top-level

  // Live binding (null when idle/offline)
  taskId: string | null;
  taskKind: string | null; // ActiveTask.kind
  taskPhase: string | null; // ActiveTask.phase, raw
  progress: number | null; // 0..1 normalized (reviewed/total), null if unknown
  costUsd: number; // running cost for current task, 0 if none
  elapsedS: number; // seconds on current task, 0 if none

  pendingApprovalId: string | null; // ApprovalItem.id if this agent is gated

  lastEventAt: number; // epoch ms of most recent activity touching this agent
  recencyScore: number; // 0..1, decays with age, drives glow/size
}

export type ActivityKind =
  | "task_started"
  | "task_done"
  | "task_failed"
  | "approval_pending"
  | "handoff" // synthesized when activity references two agents
  | "note"
  | "system"; // from useActivityFeed entries with no agent

export interface ActivityItem {
  id: string;
  at: number; // epoch ms
  kind: ActivityKind;
  agentId: string | null; // primary actor
  toAgentId: string | null; // target for handoff, else null
  taskId: string | null;
  title: string; // user-facing one-liner (mapped copy)
  detail?: string; // tool name, phase, etc.
  requestId?: string | null; // links to execution stream
}

export interface AgentLink {
  id: string; // `${from}->${to}`
  from: string; // agent id
  to: string; // agent id
  kind: "org" | "handoff";
  active: boolean; // true = pulse now (recent handoff)
  at?: number; // epoch ms for handoff links
}

export interface LiveRunSummary {
  requestId: string;
  status: "idle" | "running" | "waiting" | "completed" | "failed" | "timeout";
  currentStep: string; // liveStatus or currentStep.summary
  stepIndex: number;
  totalSteps: number; // -1 if unknown
  latestScreenshot?: string;
}

export type ConnectionState = "online" | "degraded" | "offline";

export interface TheaterCounts {
  agents: number;
  working: number;
  waiting: number;
  tasksRunning: number;
  approvalsPending: number;
}

export interface TheaterModel {
  agents: AgentEntity[];
  activity: ActivityItem[]; // newest first, capped
  links: AgentLink[]; // parent->child + active handoffs
  approvals: ApprovalItem[]; // pass-through for drill-in
  liveRun: LiveRunSummary | null; // optional, from execution stream

  // health
  connection: ConnectionState;
  lastUpdateAt: number;
  counts: TheaterCounts;
}

/** An empty model that worlds can mount against safely. */
export function emptyModel(now: number): TheaterModel {
  return {
    agents: [],
    activity: [],
    links: [],
    approvals: [],
    liveRun: null,
    connection: "online",
    lastUpdateAt: now,
    counts: {
      agents: 0,
      working: 0,
      waiting: 0,
      tasksRunning: 0,
      approvalsPending: 0,
    },
  };
}
