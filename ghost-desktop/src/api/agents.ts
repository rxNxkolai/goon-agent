// Wave 8 — Agents backend API client.
// Mirrors src/types/agents.ts. Falls back to local-only when backend is offline.

import type { Agent, AgentToolFamily, AgentSpec } from "../types/agents";
import { BACKEND_BASE_URL } from "../lib/backendConfig";

const API_BASE_URL = BACKEND_BASE_URL;

function authHeaders(token: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

type BackendAgent = {
  id: string;
  user_id: string;
  name: string;
  role: string;
  description: string;
  avatar_glyph: string;
  accent_hex: string;
  status: string;
  enabled: boolean;
  archived: boolean;
  is_default: boolean;
  tools_allowed: string[];
  assigned_skills?: string[];
  permissions: Record<string, boolean>;
  memory_scope: string;
  model_preference: string;
  autonomy_level: string;
  spending_policy: Record<string, unknown>;
  system_instructions?: string;
  created_at: number;
  updated_at: number;
};

function fromBackend(b: BackendAgent): Agent {
  const ts = (sec: number) => new Date(sec * 1000).toISOString();
  const perms = b.permissions || {};
  return {
    id: b.id,
    user_id: b.user_id,
    name: b.name,
    role: (b.role as Agent["role"]) || "custom",
    description: b.description || "",
    avatar_glyph: b.avatar_glyph || "✦",
    accent_hex: b.accent_hex || "#c8a87a",
    status: (b.status as Agent["status"]) || "idle",
    enabled: !!b.enabled,
    tools_allowed: (b.tools_allowed || []) as AgentToolFamily[],
    assigned_skills: b.assigned_skills || [],
    permissions: {
      can_read_email: !!perms.can_read_email,
      can_send_email: !!perms.can_send_email,
      can_open_apps: !!perms.can_open_apps,
      can_browse_web: !!perms.can_browse_web,
      can_read_files: !!perms.can_read_files,
      can_write_files: !!perms.can_write_files,
      can_delete_files: !!perms.can_delete_files,
      can_take_screenshots: !!perms.can_take_screenshots,
    },
    memory_scope: (b.memory_scope as Agent["memory_scope"]) || "shared",
    model_preference: (b.model_preference as Agent["model_preference"]) || "auto",
    autonomy_level: (b.autonomy_level as Agent["autonomy_level"]) || "ASK_ALWAYS",
    spending_policy: (b.spending_policy as Agent["spending_policy"]) ?? {
      can_spend_money: false, requires_approval: true, per_task_limit_usd: 0,
      monthly_limit_usd: 0, merchant_allowlist: [], blocked_categories: [],
      receipt_required: true, human_approval_required: true,
    },
    system_instructions: b.system_instructions || "",
    is_template: false,
    created_at: ts(b.created_at),
    updated_at: ts(b.updated_at),
  };
}

async function safeJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch { /* noop */ }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const agentsApi = {
  /** Returns true when the backend honoured the request. Throws otherwise. */
  async list(token: string): Promise<{ agents: Agent[]; default_id: string | null }> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents`, { headers: authHeaders(token) });
    const body = await safeJson<{ count: number; agents: BackendAgent[] }>(res);
    const agents = (body.agents || []).map(fromBackend);
    const def = (body.agents || []).find((a) => a.is_default)?.id ?? null;
    return { agents, default_id: def };
  },

  async create(token: string, agent: Partial<Agent>): Promise<Agent> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify(toBackendInput(agent)),
    });
    const body = await safeJson<{ agent: BackendAgent | null }>(res);
    if (!body.agent) throw new Error("Server did not return agent");
    return fromBackend(body.agent);
  },

  async update(token: string, id: string, patch: Partial<Agent>): Promise<Agent | null> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents/${id}`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify(toBackendInput(patch)),
    });
    const body = await safeJson<{ agent: BackendAgent | null; updated?: boolean }>(res);
    return body.agent ? fromBackend(body.agent) : null;
  },

  async archive(token: string, id: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents/${id}`, {
      method: "DELETE",
      headers: authHeaders(token),
    });
    await safeJson<unknown>(res);
  },

  async setDefault(token: string, id: string): Promise<void> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents/${id}/default`, {
      method: "POST",
      headers: authHeaders(token),
    });
    await safeJson<unknown>(res);
  },

  async logActivity(token: string, id: string, kind: string, summary: string): Promise<void> {
    try {
      await fetch(`${API_BASE_URL}/api/v3/agents/${id}/activity`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ kind, summary }),
      });
    } catch { /* best-effort */ }
  },

  async listActivity(token: string, id: string, limit = 10): Promise<Array<{ ts: number; kind: string; summary: string }>> {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v3/agents/${id}/activity?limit=${limit}`, {
        headers: authHeaders(token),
      });
      if (!res.ok) return [];
      const body = (await res.json()) as { items?: Array<{ ts: number; kind: string; summary: string }> };
      return body.items ?? [];
    } catch { return []; }
  },

  /** Ask Vance to design a new agent from a brief. Returns the backend's honest
   *  envelope (ok:false + reason for empty_brief / no_local_model / unparseable);
   *  only auth/5xx throw. */
  async design(
    token: string,
    brief: string,
    existingNames: string[] = [],
  ): Promise<{ ok: boolean; agent?: AgentSpec; reason?: string; detail?: string }> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents/design`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ brief, existing_names: existingNames }),
    });
    return safeJson<{ ok: boolean; agent?: AgentSpec; reason?: string; detail?: string }>(res);
  },

  async designStatus(token: string): Promise<{ available: boolean; reason: string | null }> {
    const res = await fetch(`${API_BASE_URL}/api/v3/agents/design/status`, {
      headers: authHeaders(token),
    });
    return safeJson<{ available: boolean; reason: string | null }>(res);
  },

  /** R15 — standing permission for Vance to assign skills to agents on its own.
   *  User-initiated assignment never needs this; it gates the autonomous path. */
  async getAssignPermission(token: string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v3/agents/assign-permission`, { headers: authHeaders(token) });
      if (!res.ok) return false;
      const body = (await res.json()) as { granted?: boolean };
      return !!body.granted;
    } catch { return false; }
  },

  async setAssignPermission(token: string, granted: boolean): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE_URL}/api/v3/agents/assign-permission`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ granted }),
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { granted?: boolean };
      return !!body.granted;
    } catch { return false; }
  },
};

function toBackendInput(a: Partial<Agent>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (a.name !== undefined) out.name = a.name;
  if (a.role !== undefined) out.role = a.role;
  if (a.description !== undefined) out.description = a.description;
  if (a.avatar_glyph !== undefined) out.avatar_glyph = a.avatar_glyph;
  if (a.accent_hex !== undefined) out.accent_hex = a.accent_hex;
  if (a.status !== undefined) out.status = a.status;
  if (a.enabled !== undefined) out.enabled = a.enabled;
  if (a.tools_allowed !== undefined) out.tools_allowed = a.tools_allowed;
  if (a.assigned_skills !== undefined) out.assigned_skills = a.assigned_skills;
  if (a.permissions !== undefined) out.permissions = a.permissions;
  if (a.memory_scope !== undefined) out.memory_scope = a.memory_scope;
  if (a.model_preference !== undefined) out.model_preference = a.model_preference;
  if (a.autonomy_level !== undefined) out.autonomy_level = a.autonomy_level;
  if (a.spending_policy !== undefined) out.spending_policy = a.spending_policy;
  if (a.system_instructions !== undefined) out.system_instructions = a.system_instructions;
  return out;
}
