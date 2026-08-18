/**
 * Vance — workflow schema (relocated from studio/ in Phase 2a.1).
 *
 * A Workflow is a named, reusable multi-agent configuration. One-click
 * reactivate. Ships the schema, sample workflows; activation is
 * approval-gated, no auto-runs.
 */

// Permission map inlined here in v3 — was previously imported from studio/agentTemplate
// (deleted during the full-frontend rebuild).
export type AgentPermissionMap = Record<string, "allow" | "ask" | "deny">;

export type WorkflowSurface = "sidebar" | "home" | "overlay";

export interface AgentRef {
  id: string;
  name: string;
  role: string;
}

export interface WorkflowTrigger {
  kind: "schedule" | "pattern";
  detail: string;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  agents: AgentRef[];
  permissions: Partial<AgentPermissionMap>;
  defaultTask?: string;
  triggers?: WorkflowTrigger[];
  pinnedTo?: WorkflowSurface;
  createdAt: number;
  lastUsedAt?: number;
}

export const SAMPLE_WORKFLOWS: Workflow[] = [
  {
    id: "investor-update",
    name: "Investor update",
    description: "Vance + Atlas + Echo + Writer with files/drafts, dashboard read, Gmail drafts only.",
    agents: [
      { id: "vance", name: "Vance", role: "Housemaster" },
      { id: "atlas", name: "Atlas", role: "Research operator" },
      { id: "echo", name: "Echo", role: "Voice editor" },
      { id: "writer", name: "Writer", role: "Long-form writer" },
    ],
    permissions: { files: "allow", browser: "ask", gmail: "ask" },
    defaultTask: "Draft this quarter's investor update covering revenue, churn, and three product wins.",
    pinnedTo: "home",
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 7,
  },
  {
    id: "morning-briefing",
    name: "Morning briefing",
    description: "Iris reads inbox + calendar, returns the day's plan at 7:30am.",
    agents: [{ id: "iris", name: "Iris", role: "Chief of staff" }],
    permissions: { gmail: "allow", calendar: "allow" },
    defaultTask: "Compose today's briefing: top three threads, calendar blockers, focus suggestion.",
    triggers: [{ kind: "schedule", detail: "weekdays · 07:30 local" }],
    pinnedTo: "sidebar",
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 14,
  },
  {
    id: "code-review",
    name: "Code review",
    description: "Code Reviewer + Atlas with repo files and github.com browser scope.",
    agents: [
      { id: "code-reviewer", name: "Code Reviewer", role: "PR reviewer" },
      { id: "atlas", name: "Atlas", role: "Research operator" },
    ],
    permissions: { files: "allow", browser: "ask" },
    defaultTask: "Review the open PR. Flag risk, surface tests to add, suggest inline fixes.",
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 3,
  },
  {
    id: "yc-application",
    name: "YC application",
    description: "Three drafting agents working in parallel on the application long-form.",
    agents: [
      { id: "echo", name: "Echo", role: "Voice editor" },
      { id: "atlas", name: "Atlas", role: "Research operator" },
      { id: "writer", name: "Writer", role: "Long-form writer" },
    ],
    permissions: { files: "allow", browser: "ask" },
    defaultTask: "Draft the YC application sections: founders, traction, product, why now.",
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 1,
  },
  {
    id: "weekly-newsletter",
    name: "Weekly newsletter",
    description: "Writer + Atlas + Echo. Pulls highlights, drafts copy, opens in your editor.",
    agents: [
      { id: "writer", name: "Writer", role: "Long-form writer" },
      { id: "atlas", name: "Atlas", role: "Research operator" },
      { id: "echo", name: "Echo", role: "Voice editor" },
    ],
    permissions: { files: "allow", browser: "ask" },
    defaultTask: "Draft this week's newsletter: three picks, one essay, one quiet recommendation.",
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 9,
  },
];
