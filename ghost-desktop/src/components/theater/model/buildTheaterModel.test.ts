import { describe, it, expect } from "vitest";
import { buildTheaterModel, type BuildInputs } from "./buildTheaterModel";
import { DONE_WINDOW_MS, HANDOFF_KEEP_MS, HANDOFF_PULSE_MS } from "./constants";
import type { Agent, AgentActivity } from "../../../types/agents";
import type { ActiveTask } from "../../../hooks/useActiveTasks";
import type { ApprovalItem } from "../../../hooks/usePendingApprovals";

const NOW = Date.UTC(2026, 5, 14, 12, 0, 0); // fixed clock for deterministic decay

// ── fixtures ────────────────────────────────────────────────────────────────

function makeAgent(over: Partial<Agent> & { id: string; name: string; role: Agent["role"] }): Agent {
  return {
    description: "",
    avatar_glyph: "A",
    accent_hex: "#c8a87a",
    status: "idle",
    enabled: true,
    tools_allowed: [],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: false,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "shared",
    model_preference: "auto",
    autonomy_level: "AUTO_SAFE",
    spending_policy: {
      can_spend_money: false,
      requires_approval: true,
      per_task_limit_usd: 0,
      monthly_limit_usd: 0,
      merchant_allowlist: [],
      blocked_categories: [],
      receipt_required: true,
      human_approval_required: true,
    },
    is_template: false,
    created_at: new Date(NOW - 1_000_000).toISOString(),
    updated_at: new Date(NOW - 1_000_000).toISOString(),
    ...over,
  };
}

function makeTask(over: Partial<ActiveTask> & { id: string }): ActiveTask {
  return {
    kind: "triage",
    phase: "reading",
    reviewed: 0,
    total: 0,
    draftsReady: 0,
    archived: 0,
    urgentCount: 0,
    costUsd: 0,
    elapsedS: 0,
    status: "running",
    ...over,
  };
}

function baseInputs(over: Partial<BuildInputs>): BuildInputs {
  return {
    agents: [],
    agentActivity: [],
    defaultAgentId: null,
    tasks: [],
    feedEntries: [],
    feedError: null,
    approvals: [],
    approvalsError: null,
    exec: null,
    now: NOW,
    ...over,
  };
}

// ── connection ───────────────────────────────────────────────────────────────

describe("buildTheaterModel — connection state", () => {
  it("is online when sources are quiet but not erroring", () => {
    const m = buildTheaterModel(baseInputs({ agents: [makeAgent({ id: "a", name: "A", role: "inbox" })] }));
    expect(m.connection).toBe("online");
  });

  it("is offline only when every source is dark", () => {
    const m = buildTheaterModel(
      baseInputs({
        tasks: [],
        feedError: "offline",
        exec: { isConnected: false, state: { status: "idle", events: [], currentStep: null, latestScreenshot: "", currentUrl: "", pageTitle: "", stepIndex: -1, totalSteps: -1, error: null, liveStatus: "", meta: {} } },
      }),
    );
    expect(m.connection).toBe("offline");
  });

  it("is degraded for auth/endpoint errors, not network", () => {
    const m = buildTheaterModel(baseInputs({ feedError: "401" }));
    expect(m.connection).toBe("degraded");
  });

  it("is not offline merely because there is no work", () => {
    const m = buildTheaterModel(baseInputs({ tasks: [], feedError: null }));
    expect(m.connection).toBe("online");
  });
});

// ── lifecycle derivation ──────────────────────────────────────────────────────

describe("buildTheaterModel — lifecycle", () => {
  // Binds the task to its agent via the activity ladder: a task_started whose
  // summary names the task id. This mirrors the real binding path since tasks
  // carry no agent id.
  function startedFor(agentId: string, taskId: string, at = NOW - 3_000): AgentActivity {
    return { agent_id: agentId, ts: new Date(at).toISOString(), kind: "task_started", summary: `working ${taskId}` };
  }

  it("binds a running task to its agent via activity => working with progress", () => {
    const agent = makeAgent({ id: "t1", name: "Triage", role: "inbox" });
    const worker = makeAgent({ id: "tri", name: "Triager", role: "research" });
    const task = makeTask({ id: "task-1", kind: "triage", status: "running", reviewed: 3, total: 10 });
    const m = buildTheaterModel(
      baseInputs({ agents: [agent, worker], tasks: [task], agentActivity: [startedFor("tri", "task-1")] }),
    );
    const tri = m.agents.find((a) => a.id === "tri")!;
    expect(tri.lifecycle).toBe("working");
    expect(tri.progress).toBeCloseTo(0.3, 5);
    expect(m.counts.working).toBe(1);
    expect(m.counts.tasksRunning).toBe(1);
  });

  it("binds a task by role when an agent role equals the task kind", () => {
    // ActiveTaskKind 'generic' bound to an agent literally roled 'custom' won't
    // match; this exercises the orchestrator fallback so no task is invisible.
    const orch = makeAgent({ id: "orch", name: "Lead", role: "inbox", pinned: true });
    const task = makeTask({ id: "task-x", kind: "generic", status: "running", reviewed: 2, total: 4 });
    const m = buildTheaterModel(baseInputs({ agents: [orch], tasks: [task] }));
    const lead = m.agents.find((a) => a.id === "orch")!;
    expect(lead.lifecycle).toBe("working");
    expect(lead.progress).toBeCloseTo(0.5, 5);
  });

  it("indeterminate progress is null, not 0", () => {
    const worker = makeAgent({ id: "tri", name: "Triager", role: "research" });
    const task = makeTask({ id: "task-1", kind: "triage", status: "running", reviewed: 0, total: 0 });
    const m = buildTheaterModel(
      baseInputs({ agents: [worker], tasks: [task], agentActivity: [startedFor("tri", "task-1")] }),
    );
    expect(m.agents[0]!.progress).toBeNull();
  });

  it("paused task => waiting", () => {
    const worker = makeAgent({ id: "tri", name: "Triager", role: "research" });
    const task = makeTask({ id: "task-1", kind: "triage", status: "paused" });
    const m = buildTheaterModel(
      baseInputs({ agents: [worker], tasks: [task], agentActivity: [startedFor("tri", "task-1")] }),
    );
    expect(m.agents[0]!.lifecycle).toBe("waiting");
  });

  it("pending approval => waiting and exposes the approval id", () => {
    const worker = makeAgent({ id: "tri", name: "Triager", role: "research" });
    const task = makeTask({ id: "task-1", kind: "triage", status: "running" });
    const approval: ApprovalItem = { id: "ap-9", task_id: "task-1", kind: "draft", payload: {}, created_at: NOW / 1000 };
    const m = buildTheaterModel(
      baseInputs({ agents: [worker], tasks: [task], approvals: [approval], agentActivity: [startedFor("tri", "task-1")] }),
    );
    expect(m.agents[0]!.lifecycle).toBe("waiting");
    expect(m.agents[0]!.pendingApprovalId).toBe("ap-9");
    expect(m.counts.waiting).toBe(1);
    expect(m.counts.approvalsPending).toBe(1);
  });

  it("recent task_done => done, and decays to idle after the window", () => {
    const agent = makeAgent({ id: "a", name: "A", role: "inbox" });
    const fresh: AgentActivity = { agent_id: "a", ts: new Date(NOW - 60_000).toISOString(), kind: "task_done", summary: "done" };
    const stale: AgentActivity = { agent_id: "a", ts: new Date(NOW - DONE_WINDOW_MS - 60_000).toISOString(), kind: "task_done", summary: "done" };

    const freshModel = buildTheaterModel(baseInputs({ agents: [agent], agentActivity: [fresh] }));
    expect(freshModel.agents[0]!.lifecycle).toBe("done");

    const staleModel = buildTheaterModel(baseInputs({ agents: [agent], agentActivity: [stale] }));
    expect(staleModel.agents[0]!.lifecycle).toBe("idle");
  });

  it("disabled agent with no task => offline", () => {
    const agent = makeAgent({ id: "a", name: "A", role: "inbox", enabled: false });
    const m = buildTheaterModel(baseInputs({ agents: [agent] }));
    expect(m.agents[0]!.lifecycle).toBe("offline");
  });

  it("waiting wins over working (approval beats running task)", () => {
    const worker = makeAgent({ id: "tri", name: "Triager", role: "research", pinned: true });
    const task = makeTask({ id: "task-1", kind: "triage", status: "running" });
    const approval: ApprovalItem = { id: "ap-1", task_id: "task-1", kind: "draft", payload: {}, created_at: NOW / 1000 };
    // pinned => orchestrator => task binds via fallback, then approval gates it.
    const m = buildTheaterModel(baseInputs({ agents: [worker], tasks: [task], approvals: [approval] }));
    expect(m.agents[0]!.lifecycle).toBe("waiting");
  });
});

// ── orchestrator + links ──────────────────────────────────────────────────────

describe("buildTheaterModel — orchestrator and org links", () => {
  it("picks the pinned agent as orchestrator", () => {
    const a = makeAgent({ id: "a", name: "A", role: "inbox" });
    const b = makeAgent({ id: "b", name: "B", role: "research", pinned: true });
    const m = buildTheaterModel(baseInputs({ agents: [a, b] }));
    const orch = m.agents.find((x) => x.parentId === null)!;
    expect(orch.id).toBe("b");
  });

  it("falls back to defaultAgentId, then first agent", () => {
    const a = makeAgent({ id: "a", name: "A", role: "inbox" });
    const b = makeAgent({ id: "b", name: "B", role: "research" });
    const m1 = buildTheaterModel(baseInputs({ agents: [a, b], defaultAgentId: "b" }));
    expect(m1.agents.find((x) => x.parentId === null)!.id).toBe("b");

    const m2 = buildTheaterModel(baseInputs({ agents: [a, b] }));
    expect(m2.agents.find((x) => x.parentId === null)!.id).toBe("a");
  });

  it("emits org links from orchestrator to every child", () => {
    const a = makeAgent({ id: "a", name: "A", role: "inbox" });
    const b = makeAgent({ id: "b", name: "B", role: "research" });
    const c = makeAgent({ id: "c", name: "C", role: "writer" });
    const m = buildTheaterModel(baseInputs({ agents: [a, b, c], defaultAgentId: "a" }));
    const org = m.links.filter((l) => l.kind === "org");
    expect(org).toHaveLength(2);
    expect(org.every((l) => l.from === "a")).toBe(true);
  });
});

// ── handoff synthesis ─────────────────────────────────────────────────────────

describe("buildTheaterModel — handoff synthesis", () => {
  it("synthesizes a handoff for done->started across agents within the window", () => {
    const a = makeAgent({ id: "a", name: "Ada", role: "research" });
    const b = makeAgent({ id: "b", name: "Bo", role: "writer" });
    const activity: AgentActivity[] = [
      // place the handoff inside the pulse window (< HANDOFF_PULSE_MS = 2.5s ago)
      { agent_id: "a", ts: new Date(NOW - 1_500).toISOString(), kind: "task_done", summary: "done" },
      { agent_id: "b", ts: new Date(NOW - 1_000).toISOString(), kind: "task_started", summary: "start" },
    ];
    const m = buildTheaterModel(baseInputs({ agents: [a, b], agentActivity: activity }));
    const handoffActivity = m.activity.find((x) => x.kind === "handoff");
    expect(handoffActivity).toBeTruthy();
    expect(handoffActivity!.agentId).toBe("a");
    expect(handoffActivity!.toAgentId).toBe("b");

    const handoffLink = m.links.find((l) => l.kind === "handoff");
    expect(handoffLink).toBeTruthy();
    expect(handoffLink!.active).toBe(true); // within pulse window
  });

  it("does not synthesize a handoff for the same agent", () => {
    const a = makeAgent({ id: "a", name: "Ada", role: "research" });
    const activity: AgentActivity[] = [
      { agent_id: "a", ts: new Date(NOW - 5_000).toISOString(), kind: "task_done", summary: "done" },
      { agent_id: "a", ts: new Date(NOW - 4_000).toISOString(), kind: "task_started", summary: "start" },
    ];
    const m = buildTheaterModel(baseInputs({ agents: [a], agentActivity: activity }));
    expect(m.activity.some((x) => x.kind === "handoff")).toBe(false);
  });

  it("handoff link goes inactive past the pulse window and is pruned past keep", () => {
    const a = makeAgent({ id: "a", name: "Ada", role: "research" });
    const b = makeAgent({ id: "b", name: "Bo", role: "writer" });
    const stalePulse: AgentActivity[] = [
      { agent_id: "a", ts: new Date(NOW - HANDOFF_PULSE_MS - 2_000).toISOString(), kind: "task_done", summary: "d" },
      { agent_id: "b", ts: new Date(NOW - HANDOFF_PULSE_MS - 1_000).toISOString(), kind: "task_started", summary: "s" },
    ];
    const m1 = buildTheaterModel(baseInputs({ agents: [a, b], agentActivity: stalePulse }));
    const link1 = m1.links.find((l) => l.kind === "handoff");
    expect(link1).toBeTruthy();
    expect(link1!.active).toBe(false);

    const pruned: AgentActivity[] = [
      { agent_id: "a", ts: new Date(NOW - HANDOFF_KEEP_MS - 5_000).toISOString(), kind: "task_done", summary: "d" },
      { agent_id: "b", ts: new Date(NOW - HANDOFF_KEEP_MS - 4_000).toISOString(), kind: "task_started", summary: "s" },
    ];
    const m2 = buildTheaterModel(baseInputs({ agents: [a, b], agentActivity: pruned }));
    expect(m2.links.some((l) => l.kind === "handoff")).toBe(false);
  });
});

// ── activity normalization + recency ──────────────────────────────────────────

describe("buildTheaterModel — activity + recency", () => {
  it("maps system feed entries to agentId null with kind system", () => {
    const m = buildTheaterModel(
      baseInputs({
        feedEntries: [{ id: "f1", timestamp: new Date(NOW - 1_000).toISOString(), type: "tool", tool_name: "browser", message: "Opened a page", request_id: "req-1" }],
      }),
    );
    const sys = m.activity.find((x) => x.kind === "system");
    expect(sys).toBeTruthy();
    expect(sys!.agentId).toBeNull();
    expect(sys!.title).toBe("Opened a page");
    expect(sys!.requestId).toBe("req-1");
  });

  it("activity is newest-first and capped at 80", () => {
    const entries = Array.from({ length: 200 }, (_, i) => ({
      id: `f${i}`,
      timestamp: new Date(NOW - i * 1_000).toISOString(),
      type: "t",
      message: `m${i}`,
    }));
    const m = buildTheaterModel(baseInputs({ feedEntries: entries }));
    expect(m.activity).toHaveLength(80);
    // newest first
    expect(m.activity[0]!.at).toBeGreaterThanOrEqual(m.activity[1]!.at);
  });

  it("recencyScore decays: a recent event scores higher than an old one", () => {
    const a = makeAgent({ id: "a", name: "A", role: "inbox" });
    const b = makeAgent({ id: "b", name: "B", role: "research" });
    const activity: AgentActivity[] = [
      { agent_id: "a", ts: new Date(NOW - 1_000).toISOString(), kind: "note", summary: "fresh" },
      { agent_id: "b", ts: new Date(NOW - 300_000).toISOString(), kind: "note", summary: "old" },
    ];
    const m = buildTheaterModel(baseInputs({ agents: [a, b], agentActivity: activity }));
    const ra = m.agents.find((x) => x.id === "a")!.recencyScore;
    const rb = m.agents.find((x) => x.id === "b")!.recencyScore;
    expect(ra).toBeGreaterThan(rb);
    expect(ra).toBeLessThanOrEqual(1);
    expect(rb).toBeGreaterThanOrEqual(0);
  });

  it("an agent with no events has recencyScore 0", () => {
    const a = makeAgent({ id: "a", name: "A", role: "inbox" });
    const m = buildTheaterModel(baseInputs({ agents: [a] }));
    expect(m.agents[0]!.recencyScore).toBe(0);
  });
});

// ── empty / counts ────────────────────────────────────────────────────────────

describe("buildTheaterModel — empty and counts", () => {
  it("produces a valid empty model with no agents", () => {
    const m = buildTheaterModel(baseInputs({}));
    expect(m.agents).toHaveLength(0);
    expect(m.links).toHaveLength(0);
    expect(m.counts.agents).toBe(0);
    expect(m.lastUpdateAt).toBe(NOW);
  });
});
