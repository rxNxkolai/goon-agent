// Ghost Agents V1 — local-first agent data model.
// Backend persistence can be layered on later by swapping the useAgents hook.

export type AgentRole =
  | "inbox"
  | "browser"
  | "operator"
  | "shopping"
  | "calendar"
  | "research"
  | "writer"
  | "coding"
  | "support"
  | "bug_reporter"
  | "custom";

/** Minimalist persona avatar archetypes. An agent's avatar_type selects one;
 *  when unset it is derived from the role via roleToAvatarType. The figure is
 *  colored per agent by accent_hex at render time. */
export type AvatarType =
  | "neutral"
  | "female"
  | "male"
  | "robot"
  | "executive"
  | "creative"
  | "analyst"
  | "scholar"
  | "operator"
  | "scout";

export type AgentStatus = "idle" | "working" | "waiting_approval" | "paused" | "error";

export type AgentAutonomy = "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM";

export type AgentMemoryScope = "shared" | "isolated" | "session_only";

export type AgentToolFamily =
  | "email"
  | "calendar"
  | "browser"
  | "computer"
  | "files"
  | "research"
  | "code"
  | "notes"
  | "shopping"
  | "screen";

// Spending policy — UI placeholder for now. Real money flows are gated.
export type SpendingPolicy = {
  can_spend_money: boolean;        // false by default
  requires_approval: boolean;      // true always
  per_task_limit_usd: number;      // 0 = disabled
  monthly_limit_usd: number;       // 0 = disabled
  merchant_allowlist: string[];    // hostname or merchant name
  blocked_categories: string[];    // e.g. "alcohol", "gambling"
  receipt_required: boolean;
  human_approval_required: boolean;
};

export const DEFAULT_SPENDING_POLICY: SpendingPolicy = {
  can_spend_money: false,
  requires_approval: true,
  per_task_limit_usd: 0,
  monthly_limit_usd: 0,
  merchant_allowlist: [],
  blocked_categories: [],
  receipt_required: true,
  human_approval_required: true,
};

export type Agent = {
  id: string;
  user_id?: string;            // optional — local-first, fills when backend persists
  name: string;                // user-visible
  role: AgentRole;             // semantic role
  description: string;         // 1-3 sentences
  avatar_glyph: string;        // single emoji or short letter (legacy fallback)
  avatar_type?: AvatarType;    // minimalist persona avatar; falls back to role-derived
  accent_hex: string;          // tint colour (defaults to ghost-gold)
  status: AgentStatus;
  enabled: boolean;
  tools_allowed: AgentToolFamily[];
  assigned_skills?: string[];  // R15 — marketplace skill/plugin ids assigned to this agent
  permissions: {
    can_read_email: boolean;
    can_send_email: boolean;
    can_open_apps: boolean;
    can_browse_web: boolean;
    can_read_files: boolean;
    can_write_files: boolean;
    can_delete_files: boolean;       // false by default — destructive
    can_take_screenshots: boolean;
  };
  memory_scope: AgentMemoryScope;
  model_preference: "auto" | "cheap" | "balanced" | "premium";
  autonomy_level: AgentAutonomy;
  spending_policy: SpendingPolicy;
  system_instructions?: string;  // Wave 10 — user-defined personality
  is_template: boolean;        // true for built-in seeds
  is_preset?: boolean;         // Wave 9.2 — true for protected/curated presets
  pinned?: boolean;            // v3 — true when shown in sidebar Pinned section (max 3)
  created_at: string;          // ISO
  updated_at: string;          // ISO
};

// Recent activity item — small projection for the agent card.
export type AgentActivity = {
  agent_id: string;
  ts: string;                  // ISO
  kind: "task_started" | "task_done" | "task_failed" | "approval_pending" | "note";
  summary: string;
};

// ── Templates ───────────────────────────────────────────────────────────────

export type AgentTemplate = Omit<Agent, "id" | "created_at" | "updated_at" | "status">;

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    name: "Inbox Agent",
    role: "inbox",
    description: "Triages your Gmail inbox. Drafts replies for review. Never sends without approval.",
    avatar_glyph: "✉",
    accent_hex: "#c8a87a",
    enabled: true,
    tools_allowed: ["email", "calendar", "research"],
    permissions: {
      can_read_email: true,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "shared",
    model_preference: "balanced",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Browser Agent",
    role: "browser",
    description: "Navigates the web, fills forms, extracts content, and opens pages on your behalf.",
    avatar_glyph: "◷",
    accent_hex: "#9cb4d4",
    enabled: true,
    tools_allowed: ["browser", "research", "screen"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: true,
    },
    memory_scope: "shared",
    model_preference: "balanced",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Operator Agent",
    role: "operator",
    description: "Opens and controls your desktop apps. Respects approval gates.",
    avatar_glyph: "▣",
    accent_hex: "#c8a87a",
    enabled: true,
    tools_allowed: ["computer", "browser", "screen"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: true,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: true,
    },
    memory_scope: "shared",
    model_preference: "balanced",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Shopping Scout",
    role: "shopping",
    description: "Compares prices, builds carts, and surfaces deals. Cannot complete purchases without your approval.",
    avatar_glyph: "$",
    accent_hex: "#a8c4a0",
    enabled: false, // disabled by default — agent commerce coming soon
    tools_allowed: ["browser", "research", "shopping"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "isolated",
    model_preference: "balanced",
    autonomy_level: "ASK_ALWAYS",
    spending_policy: { ...DEFAULT_SPENDING_POLICY, per_task_limit_usd: 50, monthly_limit_usd: 200 },
    is_template: true,
  },
  {
    name: "Calendar Agent",
    role: "calendar",
    description: "Plans your week, blocks focus time, schedules meetings, and surfaces conflicts.",
    avatar_glyph: "▤",
    accent_hex: "#d4b89c",
    enabled: true,
    tools_allowed: ["calendar", "email"],
    permissions: {
      can_read_email: true,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: false,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "shared",
    model_preference: "cheap",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Research Agent",
    role: "research",
    description: "Searches the web, summarises sources, and produces clean briefs with citations.",
    avatar_glyph: "◇",
    accent_hex: "#bca0d4",
    enabled: true,
    tools_allowed: ["browser", "research", "notes"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: true,
      can_write_files: true,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "shared",
    model_preference: "balanced",
    autonomy_level: "AUTO_MEDIUM",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Coding Agent",
    role: "coding",
    description: "Writes, reviews, and refactors code. Reads your local files only after you allow it.",
    avatar_glyph: "</>",
    accent_hex: "#9cb4d4",
    enabled: false,
    tools_allowed: ["code", "files", "research"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: true,
      can_write_files: true,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "isolated",
    model_preference: "premium",
    autonomy_level: "ASK_ALWAYS",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Support Agent",
    role: "support",
    description: "Answers product questions, looks up your settings, and helps recover from failed tasks.",
    avatar_glyph: "?",
    accent_hex: "#c8a87a",
    enabled: true,
    tools_allowed: ["notes", "research"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "session_only",
    model_preference: "cheap",
    autonomy_level: "AUTO_MEDIUM",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Writer Agent",
    role: "writer",
    description: "Drafts emails, posts, and briefs in clean prose. Tells you what to copy.",
    avatar_glyph: "✎",
    accent_hex: "#d4b89c",
    enabled: true,
    tools_allowed: ["notes", "research"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: true,
      can_read_files: false,
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: false,
    },
    memory_scope: "shared",
    model_preference: "balanced",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
  {
    name: "Bug Reporter",
    role: "bug_reporter",
    description: "Captures repro steps, screenshots, and logs from a failed run and prepares a clean report.",
    avatar_glyph: "▲",
    accent_hex: "#d4a89c",
    enabled: true,
    tools_allowed: ["screen", "notes"],
    permissions: {
      can_read_email: false,
      can_send_email: false,
      can_open_apps: false,
      can_browse_web: false,
      can_read_files: true,
      can_write_files: true,
      can_delete_files: false,
      can_take_screenshots: true,
    },
    memory_scope: "shared",
    model_preference: "cheap",
    autonomy_level: "AUTO_SAFE",
    spending_policy: DEFAULT_SPENDING_POLICY,
    is_template: true,
  },
];

/** A spec authored by Vance (POST /api/v3/agents/design). Creative/role fields
 *  only; permissions + spending are filled with safe defaults by specToAgent. */
export type AgentSpec = {
  name: string;
  role: AgentRole;
  avatar_type: AvatarType;
  accent_hex: string;
  description: string;
  system_instructions: string;   // the authored personality
  tools_allowed: AgentToolFamily[];
  autonomy_level: AgentAutonomy;
};

/** Build a full Agent from a Vance-authored spec. Permissions are derived
 *  conservatively from the tool set: no send, no write, no delete by default;
 *  money stays off; the user can widen these later. */
export function specToAgent(spec: AgentSpec): Agent {
  const now = new Date().toISOString();
  const tools = spec.tools_allowed;
  const has = (t: AgentToolFamily) => tools.includes(t);
  return {
    id: newAgentId(),
    name: spec.name,
    role: spec.role,
    description: spec.description,
    avatar_glyph: (spec.name.trim()[0] || "V").toUpperCase(),
    avatar_type: spec.avatar_type,
    accent_hex: spec.accent_hex,
    status: "idle",
    enabled: true,
    tools_allowed: tools,
    permissions: {
      can_read_email: has("email"),
      can_send_email: false,
      can_open_apps: has("computer"),
      can_browse_web: has("browser") || has("research"),
      can_read_files: has("files") || has("code"),
      can_write_files: false,
      can_delete_files: false,
      can_take_screenshots: has("screen") || has("computer"),
    },
    memory_scope: "shared",
    model_preference: "auto",
    autonomy_level: spec.autonomy_level,
    spending_policy: DEFAULT_SPENDING_POLICY,
    system_instructions: spec.system_instructions,
    is_template: false,
    is_preset: false,
    created_at: now,
    updated_at: now,
  };
}

export function newAgentId(): string {
  // Avoid crypto.randomUUID for older Electron — fall back to a timestamp+rand id.
  if (typeof crypto !== "undefined" && (crypto as Crypto).randomUUID) {
    return (crypto as Crypto).randomUUID();
  }
  return `agent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function templateToAgent(t: AgentTemplate, opts?: { preset?: boolean }): Agent {
  const now = new Date().toISOString();
  return {
    ...t,
    id: newAgentId(),
    status: "idle",
    is_template: false,
    is_preset: opts?.preset ?? false,
    created_at: now,
    updated_at: now,
  };
}

export function duplicateAgent(source: Agent, suffix: string = " (Copy)"): Agent {
  const now = new Date().toISOString();
  return {
    ...source,
    id: newAgentId(),
    name: source.name + suffix,
    is_template: false,
    is_preset: false,        // copies are always custom
    created_at: now,
    updated_at: now,
  };
}

/** Default avatar archetype for a role, used when an agent has no avatar_type. */
export function roleToAvatarType(role: AgentRole): AvatarType {
  switch (role) {
    case "inbox": return "executive";
    case "browser": return "scout";
    case "operator": return "robot";
    case "shopping": return "scout";
    case "calendar": return "analyst";
    case "research": return "scholar";
    case "writer": return "creative";
    case "coding": return "robot";
    case "support": return "operator";
    case "bug_reporter": return "analyst";
    case "custom": return "neutral";
  }
}

export function roleLabel(role: AgentRole): string {
  switch (role) {
    case "inbox": return "Inbox";
    case "browser": return "Browser";
    case "operator": return "Operator";
    case "shopping": return "Shopping";
    case "calendar": return "Calendar";
    case "research": return "Research";
    case "writer": return "Writer";
    case "coding": return "Coding";
    case "support": return "Support";
    case "bug_reporter": return "Bug Reporter";
    case "custom": return "Custom";
  }
}

export function toolFamilyLabel(t: AgentToolFamily): string {
  switch (t) {
    case "email": return "Email";
    case "calendar": return "Calendar";
    case "browser": return "Browser";
    case "computer": return "Desktop";
    case "files": return "Files";
    case "research": return "Research";
    case "code": return "Code";
    case "notes": return "Notes";
    case "shopping": return "Shopping";
    case "screen": return "Screen";
  }
}
