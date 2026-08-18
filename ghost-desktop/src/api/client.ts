/**
 * Ghost API client — typed methods for all ghost-core endpoints.
 */

import type {
  ChatResponse,
  ExecutePlanResponse,
  ExecuteToolResponse,
  GoogleStatusResponse,
  PlanStep,
  AutonomyMode,
  AutonomyExecuteResponse,
} from "../types";
import { BACKEND_BASE_URL } from "../lib/backendConfig";

const API_BASE_URL = BACKEND_BASE_URL;

function authHeaders(token: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string };
    if (body.detail) return body.detail;
  } catch {
    // no-op
  }
  return `Request failed (${res.status})`;
}

async function request<T>(
  path: string,
  token: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { ...authHeaders(token), ...options?.headers },
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return res.json() as Promise<T>;
}

/**
 * Build a full screenshot URL from a relative path returned by browser tools.
 */
export function screenshotUrl(relativePath: string): string {
  return `${API_BASE_URL}${relativePath}`;
}

export type ProjectContext = {
  project_id: string;
  project_name: string;
  project_instructions: string;
};

export type AgentContextPayload = {
  id: string;
  name: string;
  role: string;
  description?: string;
  tools_allowed?: string[];
  autonomy_level?: string;
  permissions?: Record<string, boolean>;
  style?: string;
  system_instructions?: string;
};

export const ghostApi = {
  chat(
    message: string,
    token: string,
    projectContext?: ProjectContext,
    extras?: { agent_context?: AgentContextPayload },
  ): Promise<ChatResponse> {
    const body: Record<string, unknown> = { message };
    if (projectContext) body.project_context = projectContext;
    if (extras?.agent_context) body.agent_context = extras.agent_context;
    return request("/chat", token, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  executeTool(
    name: string,
    args: Record<string, unknown>,
    token: string,
  ): Promise<ExecuteToolResponse> {
    return request("/tools/execute", token, {
      method: "POST",
      body: JSON.stringify({ tool_name: name, arguments: args }),
    });
  },

  executePlan(
    plan: PlanStep[],
    approvals: Record<string, boolean>,
    autonomyMode: AutonomyMode,
    token: string,
  ): Promise<ExecutePlanResponse> {
    return request("/plan/execute", token, {
      method: "POST",
      body: JSON.stringify({
        plan,
        approvals,
        autonomy_mode: autonomyMode,
      }),
    });
  },

  autonomyResume(
    approvalToken: string,
    approved: boolean,
    token: string,
  ): Promise<AutonomyExecuteResponse> {
    return request("/autonomy/resume", token, {
      method: "POST",
      body: JSON.stringify({
        approval_token: approvalToken,
        decision: approved ? "approve" : "deny",
      }),
    });
  },

  clarifyRespond(
    clarificationId: string,
    decision: "yes" | "no",
    fields: Record<string, unknown> | null,
    token: string,
  ): Promise<ChatResponse> {
    return request("/clarify/respond", token, {
      method: "POST",
      body: JSON.stringify({
        clarification_id: clarificationId,
        decision,
        fields,
      }),
    });
  },

  googleStatus(token: string): Promise<GoogleStatusResponse> {
    return request("/connect/google/status", token, { method: "GET" });
  },

  googleConnectUrl(token: string): Promise<{ url: string }> {
    return request("/connect/google/start", token, { method: "GET" });
  },

  googleDisconnect(token: string): Promise<void> {
    return request("/connect/google/disconnect", token, { method: "POST" });
  },

  getActivity(token: string, limit: number = 50): Promise<unknown[]> {
    return request(`/activity/recent?limit=${limit}`, token, { method: "GET" });
  },

  clearActivity(token: string): Promise<void> {
    return request("/activity", token, { method: "DELETE" });
  },

  /** Polling fallback: get buffered stream events for a request */
  getStreamEvents(requestId: string): Promise<unknown[]> {
    return fetch(`${API_BASE_URL}/stream/${requestId}/events`).then((r) =>
      r.json(),
    ) as Promise<unknown[]>;
  },

  /** Build SSE stream URL for a request */
  streamUrl(requestId: string): string {
    return `${API_BASE_URL}/stream/${requestId}`;
  },

  // Profile / persona (vance-core PUT|GET /api/v3/profile, Bearer-guarded).
  getProfile(token: string): Promise<{ user_md: string; persona_md: string; max_chars: number }> {
    return request("/api/v3/profile", token, { method: "GET" });
  },

  updatePersona(
    personaMd: string,
    token: string,
  ): Promise<{ ok: boolean; written: Record<string, unknown> }> {
    return request("/api/v3/profile", token, {
      method: "PUT",
      body: JSON.stringify({ persona_md: personaMd }),
    });
  },
};
