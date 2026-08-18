import { useState, useEffect, useRef } from "react";
import type { FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../supabase";
import { STORAGE_KEYS, storageGet, storageSet } from "../lib/storage";
import { classifyAgent } from "../lib/agentClassifier";
import type { ChatSession } from "./useChatHistory";
import { BACKEND_BASE_URL } from "../lib/backendConfig";
import { toFriendly } from "../lib/errorCopy";

const API_BASE_URL = BACKEND_BASE_URL;

// ── Chat history helpers ───────────────────────────────────────────────────

function genChatId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function deriveTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  const text = first?.content?.trim() || "New chat";
  return text.length > 58 ? text.slice(0, 58) + "…" : text;
}

function persistChatSession(
  id: string,
  messages: ChatMessage[],
  projectId?: string | null,
): void {
  if (!messages.length) return;
  const all = storageGet<ChatSession[]>(STORAGE_KEYS.chatHistory, []);
  const existing = Array.isArray(all) ? all.find((c) => c.id === id) : undefined;
  const now = Date.now();
  const updated: ChatSession = {
    id,
    title: deriveTitle(messages),
    messages: messages.slice(-120),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    // Only set projectId when explicitly provided; preserve existing otherwise
    projectId: projectId !== undefined ? projectId : existing?.projectId,
  };
  const rest = Array.isArray(all) ? all.filter((c) => c.id !== id) : [];
  storageSet(STORAGE_KEYS.chatHistory, [updated, ...rest].slice(0, 40));
  window.dispatchEvent(new CustomEvent("ghost:chat-updated"));
}

function loadStoredMessages(chatId: string): ChatMessage[] {
  const all = storageGet<ChatSession[]>(STORAGE_KEYS.chatHistory, []);
  if (!Array.isArray(all)) return [];
  const session = all.find((c) => c.id === chatId);
  return (session?.messages as ChatMessage[]) ?? [];
}

type Role = "user" | "assistant";
type ChatMessage = { role: Role; content: string; toolResult?: unknown; handledBy?: string; isFallback?: boolean; requestId?: string; live?: boolean };
type ToolCall = { name: string; arguments: Record<string, unknown> };
type PlanRisk = "safe" | "medium" | "high";
type PlanStep = {
  id: string;
  title: string;
  tool_name: string;
  arguments: Record<string, unknown>;
  risk: PlanRisk;
  requires_approval: boolean;
};
type AutonomyMode = "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM" | "POWER";
type PendingApproval = {
  approval_token: string;
  tool_name: string;
  risk: "high";
  summary: string;
  payload_preview: Record<string, unknown>;
  expires_at: string;
};
type ActivityItem = { type: string; message: string };
type ClarifyPayload = {
  kind: "clarify";
  clarification_id: string;
  message: string;
  proposal_summary: string;
  missing_fields: string[];
  field_types?: Record<string, string> | null;
  proposal_preview?: Record<string, unknown> | null;
  intent?: string | null;
};
type ProviderErrorPayload = {
  code: string;
  message: string;
  provider?: string | null;
  model?: string | null;
  retryable: boolean;
};
type ModelSelection = {
  provider?: string | null;
  model?: string | null;
  profile?: string | null;
};
type ProjectContext = {
  project_id: string;
  project_name: string;
  project_instructions: string;
};
type AttachmentInput = {
  file: File;
};
type AttachmentMeta = {
  filename: string;
  content_type: string;
  size_bytes: number;
  content_text?: string | null;
};
type ChatResponse = {
  reply: string;
  request_id?: string | null;
  kind?: "normal" | "plan" | "approval" | "clarify";
  tool_call?: ToolCall | null;
  plan?: PlanStep[] | null;
  tool_result?: Record<string, unknown> | null;
  pending_approval?: PendingApproval | null;
  activity?: ActivityItem[] | null;
  clarify?: ClarifyPayload | null;
  provider_error?: ProviderErrorPayload | null;
  handled_by?: string | null;
  is_fallback?: boolean | null;
};
type ExecuteToolResponse = { ok: boolean; result: unknown };
type PlanExecutionStepResult = {
  id: string;
  tool_name: string;
  status: "done" | "skipped" | "failed";
  result?: Record<string, unknown> | null;
  error?: unknown;
};
type ExecutePlanResponse = { steps: PlanExecutionStepResult[] };

const SUCCESS_STATUSES = new Set(["SUCCESS", "OK", "COMPLETED"]);
const FAILURE_STATUSES = new Set(["NOT_IMPLEMENTED", "ERROR", "FAILED"]);

const getObjectField = (value: unknown, key: string): unknown => {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
};

async function parseApiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string };
    if (body.detail) return body.detail;
  } catch {
    // no-op
  }
  return `Request failed with status ${res.status}`;
}

export const stepSucceeded = (step: PlanExecutionStepResult): boolean => {
  const executedOk = step.status === "done";
  const result = step.result;
  if (!executedOk) return false;
  if (result === undefined || result === null) return true;
  if (typeof result !== "object") return false;
  const resultOk = getObjectField(result, "ok");
  const status = String(getObjectField(result, "status") ?? "").toUpperCase();
  if (resultOk === false || FAILURE_STATUSES.has(status)) return false;
  if (resultOk === true || SUCCESS_STATUSES.has(status)) return true;
  return false;
};

export const stepSummary = (step: PlanExecutionStepResult): string => {
  const success = stepSucceeded(step);
  if (success) {
    if (step.tool_name === "calendar.createEvent" || step.tool_name === "gcal_create_event") {
      return "Event created.";
    }
    return "Step completed.";
  }
  const source = step.error ?? step.result;
  const code = String(getObjectField(source, "code") ?? "").toUpperCase();
  const message = String(getObjectField(source, "message") ?? "").trim();
  const errorText = String(getObjectField(source, "error") ?? "").trim();
  if (message) return message;
  if (code === "NOT_IMPLEMENTED") return "Calendar tool not implemented.";
  if (code) return `Failed (${code}).`;
  if (errorText) return errorText;
  return "Step failed.";
};

export function useChat(
  session: Session | null,
  getAuthHeaders: () => Record<string, string>,
  autonomyMode: AutonomyMode = "AUTO_MEDIUM",
) {
  // Track active chat ID without causing re-renders
  const activeChatIdRef = useRef<string | null>(
    storageGet<string | null>(STORAGE_KEYS.activeChatId, null),
  );
  // Prevents auto-save from updating updatedAt when loading an existing chat
  const skipNextSaveRef = useRef(false);
  // Tracks the project the current chat belongs to
  const chatProjectIdRef = useRef<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const chatId = storageGet<string | null>(STORAGE_KEYS.activeChatId, null);
    if (!chatId) return [];
    return loadStoredMessages(chatId);
  });
  const [input, setInput] = useState("");
  const [pendingToolCall, setPendingToolCall] = useState<ToolCall | null>(null);
  const [pendingToolMessageIndex, setPendingToolMessageIndex] = useState<number | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PlanStep[] | null>(null);
  const [pendingPlanMessageIndex, setPendingPlanMessageIndex] = useState<number | null>(null);
  const [pendingPlanApprovals, setPendingPlanApprovals] = useState<Record<string, boolean>>({});
  const [pendingPlanResults, setPendingPlanResults] = useState<PlanExecutionStepResult[] | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [pendingApprovalMessageIndex, setPendingApprovalMessageIndex] = useState<number | null>(null);
  const [pendingClarify, setPendingClarify] = useState<ClarifyPayload | null>(null);
  const [pendingClarifyMessageIndex, setPendingClarifyMessageIndex] = useState<number | null>(null);
  const [clarifyFieldInput, setClarifyFieldInput] = useState("");
  const [activityFeed, setActivityFeed] = useState<ActivityItem[]>([]);
  const [draftTo, setDraftTo] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [lastDraftId, setLastDraftId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Stable request ID for SSE stream correlation — set before each request
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);

  // ── Auto-save chat history ────────────────────────────────────────────────
  useEffect(() => {
    if (!messages.length) return;
    // Loading an existing chat should NOT bump updatedAt (which would reorder the list)
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (!activeChatIdRef.current) {
      activeChatIdRef.current = genChatId();
      storageSet(STORAGE_KEYS.activeChatId, activeChatIdRef.current);
    }
    persistChatSession(activeChatIdRef.current, messages, chatProjectIdRef.current);
  }, [messages]);

  // ── New-chat event (from Sidebar "+ New Chat" button) ────────────────────
  useEffect(() => {
    const handler = (e: Event) => {
      activeChatIdRef.current = null;
      storageSet(STORAGE_KEYS.activeChatId, null);
      setMessages([]);
      setPendingToolCall(null);
      setPendingPlan(null);
      setPendingPlanApprovals({});
      setPendingPlanResults(null);
      setPendingApproval(null);
      setPendingClarify(null);
      setActivityFeed([]);
      setLastDraftId(null);
      // Optional prefill: surfaces (quick tiles, connector chips, the command
      // palette slash-commands) can pass detail.prefill to seed the composer so
      // the user just reviews and presses Enter. No prefill = a clean blank chat.
      const prefill = (e as CustomEvent<{ prefill?: string }>).detail?.prefill;
      setInput(typeof prefill === "string" ? prefill : "");
      window.dispatchEvent(new CustomEvent("ghost:chat-updated"));
    };
    window.addEventListener("ghost:new-chat", handler);
    return () => window.removeEventListener("ghost:new-chat", handler);
  }, []);

  // ── Load-chat event (from Sidebar clicking a chat) ───────────────────────
  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (!id) return;
      const stored = loadStoredMessages(id);
      // Look up the session to restore its project association
      const all = storageGet<import("./useChatHistory").ChatSession[]>(STORAGE_KEYS.chatHistory, []);
      const session = Array.isArray(all) ? all.find((c) => c.id === id) : undefined;
      const sessionProjectId = session?.projectId ?? null;
      chatProjectIdRef.current = sessionProjectId;
      // Restore the project context for this chat
      window.dispatchEvent(
        new CustomEvent("ghost:restore-project", { detail: { projectId: sessionProjectId } }),
      );
      // Skip the auto-save triggered by setMessages so we don't bump updatedAt
      skipNextSaveRef.current = true;
      activeChatIdRef.current = id;
      storageSet(STORAGE_KEYS.activeChatId, id);
      setMessages(stored);
      setPendingToolCall(null);
      setPendingPlan(null);
      setPendingPlanApprovals({});
      setPendingPlanResults(null);
      setPendingApproval(null);
      setPendingClarify(null);
      setActivityFeed([]);
      setLastDraftId(null);
    };
    window.addEventListener("ghost:load-chat", handler);
    return () => window.removeEventListener("ghost:load-chat", handler);
  }, []);

  const appendAssistantError = (err: unknown) => {
    // Turn any failure into calm, honest, actionable copy in Vance's voice.
    // friendlyError handles network/offline, 401/429/5xx, timeout/abort, and
    // known reason strings; the generic fallback stays honest about failing.
    const text = toFriendly(err);
    setMessages((prev) => [...prev, { role: "assistant", content: text }]);
  };

  const appendAssistantMessage = (content: string) => {
    setMessages((prev) => [...prev, { role: "assistant", content }]);
  };

  const clearPendingState = () => {
    setPendingToolCall(null);
    setPendingToolMessageIndex(null);
    setPendingPlan(null);
    setPendingPlanMessageIndex(null);
    setPendingPlanApprovals({});
    setPendingPlanResults(null);
    setPendingApproval(null);
    setPendingApprovalMessageIndex(null);
    setPendingClarify(null);
    setPendingClarifyMessageIndex(null);
    setClarifyFieldInput("");
    setActivityFeed([]);
    setLastDraftId(null);
  };

  const stepNeedsExplicitApproval = (step: PlanStep, _mode: AutonomyMode) => {
    return step.risk === "high";
  };

  const buildInitialPlanApprovals = (plan: PlanStep[], mode: AutonomyMode) => {
    const next: Record<string, boolean> = {};
    for (const step of plan) {
      if (stepNeedsExplicitApproval(step, mode)) {
        next[step.id] = false;
      }
    }
    return next;
  };

  const handleChatResponsePending = (data: ChatResponse, replyIndex: number) => {
    if (data.tool_call) {
      setPendingToolCall(data.tool_call);
      setPendingToolMessageIndex(replyIndex);
      setPendingPlan(null);
      setPendingPlanMessageIndex(null);
      setPendingPlanApprovals({});
      setPendingPlanResults(null);
      setPendingApproval(null);
      setPendingApprovalMessageIndex(null);
      setPendingClarify(null);
      setPendingClarifyMessageIndex(null);
      if (data.tool_call.name === "gmail_create_draft") {
        setDraftTo(String(data.tool_call.arguments.to ?? ""));
        setDraftSubject(String(data.tool_call.arguments.subject ?? ""));
        setDraftBody(String(data.tool_call.arguments.body ?? ""));
      }
    } else if (data.pending_approval) {
      setPendingApproval(data.pending_approval);
      setPendingApprovalMessageIndex(replyIndex);
      setPendingToolCall(null);
      setPendingToolMessageIndex(null);
      setPendingPlan(null);
      setPendingPlanMessageIndex(null);
      setPendingPlanApprovals({});
      setPendingPlanResults(null);
      setPendingClarify(null);
      setPendingClarifyMessageIndex(null);
    } else if (data.kind === "clarify" && data.clarify) {
      setPendingClarify(data.clarify);
      setPendingClarifyMessageIndex(replyIndex);
      setPendingApproval(null);
      setPendingApprovalMessageIndex(null);
      setPendingToolCall(null);
      setPendingToolMessageIndex(null);
      setPendingPlan(null);
      setPendingPlanMessageIndex(null);
      setPendingPlanApprovals({});
      setPendingPlanResults(null);
    } else if (data.plan && data.plan.length > 0) {
      setPendingPlan(data.plan);
      setPendingPlanMessageIndex(replyIndex);
      setPendingPlanApprovals(buildInitialPlanApprovals(data.plan, autonomyMode));
      setPendingPlanResults(null);
      setPendingToolCall(null);
      setPendingToolMessageIndex(null);
      setPendingApproval(null);
      setPendingApprovalMessageIndex(null);
      setPendingClarify(null);
      setPendingClarifyMessageIndex(null);
    } else {
      clearPendingState();
    }
  };

  const onSend = async (event: FormEvent, modelSelection?: ModelSelection | null, attachmentInputs?: AttachmentInput[], projectContext?: ProjectContext, messageOverride?: string) => {
    event.preventDefault();
    if (!session) {
      appendAssistantMessage("Please log in to send messages.");
      return;
    }
    const message = (messageOverride ?? input).trim();
    if (!message || isLoading) return;

    setInput("");
    // Track project association for this chat
    chatProjectIdRef.current = projectContext?.project_id ?? null;
    setMessages((prev) => [...prev, { role: "user", content: message }]);
    // Generate a stable request ID so the UI can connect to the SSE stream
    // before the HTTP response arrives.
    const reqId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    setActiveRequestId(reqId);
    setIsLoading(true);

    try {
      const ghostSettings = (() => {
        try {
          const raw = localStorage.getItem("ghost_settings");
          return raw ? JSON.parse(raw) as { assistantName?: string; tone?: string } : null;
        } catch { return null; }
      })();

      const activePresetId = (() => {
        try { return localStorage.getItem("ghost_preset") || null; } catch { return null; }
      })();

      const payload: Record<string, unknown> = { message, autonomy_mode: autonomyMode, request_id: reqId };
      if (modelSelection?.provider || modelSelection?.model) {
        payload.model_selection = modelSelection;
      }
      if (projectContext) {
        payload.project_context = projectContext;
      }
      if (ghostSettings && (ghostSettings.assistantName || ghostSettings.tone)) {
        payload.persona = {
          assistant_name: ghostSettings.assistantName || null,
          tone: ghostSettings.tone || null,
        };
      }
      if (activePresetId) {
        payload.preset_id = activePresetId;
      }

      // Wave 8 — pass selected AI Team agent context (read from localStorage to
      // avoid plumbing through every onSend caller).
      // Wave 9.1 (G26) — when no agent is locked, run the local classifier
      // and auto-attach the suggested agent if confidence >= 0.65 so the
      // "Handled by" badge always lands.
      try {
        const cached = localStorage.getItem("ghost:agents:v1");
        const list = cached ? (JSON.parse(cached) as Array<Record<string, unknown>>) : [];
        const lockedId = localStorage.getItem("ghost:agents:active_route");
        let chosen: Record<string, unknown> | undefined;
        if (lockedId) {
          chosen = list.find((a) => a.id === lockedId);
        } else {
          const suggestion = classifyAgent(message);
          if (suggestion && suggestion.confidence >= 0.65) {
            const candidate = list.find((a) => a.role === suggestion.role && a.enabled !== false);
            if (candidate) {
              chosen = candidate;
            }
          }
        }
        if (chosen) {
          payload.agent_context = {
            id: String(chosen.id),
            name: String(chosen.name),
            role: String(chosen.role),
            description: chosen.description ? String(chosen.description) : undefined,
            tools_allowed: Array.isArray(chosen.tools_allowed) ? (chosen.tools_allowed as string[]) : undefined,
            autonomy_level: chosen.autonomy_level ? String(chosen.autonomy_level) : undefined,
            permissions: (chosen.permissions as Record<string, boolean> | undefined) ?? undefined,
            style: ghostSettings?.tone || undefined,
            system_instructions: chosen.system_instructions ? String(chosen.system_instructions) : undefined,
          };
        }
      } catch { /* agent context is optional */ }

      // Read attachment file contents and build metadata
      if (attachmentInputs && attachmentInputs.length > 0) {
        const metas: AttachmentMeta[] = await Promise.all(
          attachmentInputs.map(async (att) => {
            const meta: AttachmentMeta = {
              filename: att.file.name,
              content_type: att.file.type || "application/octet-stream",
              size_bytes: att.file.size,
            };
            // Read text content for text-based files
            if (att.file.type.startsWith("text/") || /\.(txt|md|csv|json|xml|html|css|js|ts|py|yaml|yml|toml|ini|cfg|log)$/i.test(att.file.name)) {
              try {
                meta.content_text = await att.file.text();
              } catch { /* skip unreadable */ }
            }
            return meta;
          }),
        );
        payload.attachments = metas;
      }

      // Request timeout so a hung backend or stalled network can't leave
      // the UI in "thinking forever" state. 90s is generous for slow LLM
      // calls but small enough that a stuck request unwinds before the
      // user gives up. (Stability Wave 2026-04-26.)
      const _chatTimeoutCtrl = new AbortController();
      const _chatTimeoutId = setTimeout(() => _chatTimeoutCtrl.abort(), 90_000);
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/chat`, {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
          signal: _chatTimeoutCtrl.signal,
        });
      } catch (e) {
        clearTimeout(_chatTimeoutId);
        // Surface as an AbortError so appendAssistantError maps it to the
        // calm "that took longer than expected" timeout copy.
        if ((e as Error)?.name === "AbortError") {
          const timeoutErr = new Error("Vance didn't respond in time.");
          timeoutErr.name = "AbortError";
          throw timeoutErr;
        }
        throw e;
      }
      clearTimeout(_chatTimeoutId);
      if (res.status === 401) {
        // Session expired — sign out so onAuthStateChange transitions back to login screen
        void supabase.auth.signOut();
        throw new Error("session_expired");
      }
      if (!res.ok) throw new Error(await parseApiError(res));

      const data: ChatResponse = await res.json();

      // Handle structured provider errors — show the clean user-facing message only
      if (data.provider_error) {
        const pe = data.provider_error;
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: `Error: ${pe.message}` },
        ]);
        setIsLoading(false);
        return;
      }

      const activityItems = data.activity ?? [];
      if (activityItems.length > 0) {
        setActivityFeed((prev) => [...prev, ...activityItems]);
      }
      setMessages((prev) => {
        const next: ChatMessage[] = [...prev, { role: "assistant", content: data.reply, handledBy: data.handled_by ?? undefined, isFallback: data.is_fallback ?? undefined, requestId: reqId, live: data.kind === "normal" }];
        const replyIndex = next.length - 1;
        if (data.tool_result != null) {
          // empty content so only the ToolResultCard renders — no raw "Tool result:" label
          next.push({ role: "assistant", content: "", toolResult: data.tool_result });
        }
        handleChatResponsePending(data, replyIndex);
        return next;
      });
      // Wave 9 — auto-write agent activity when this turn was handled by an agent.
      if (data.handled_by) {
        try {
          const activeId = localStorage.getItem("ghost:agents:active_route");
          if (activeId) {
            const kind = data.kind === "approval" ? "approval_pending"
              : data.kind === "clarify" ? "note"
              : data.tool_call ? "task_started"
              : "task_done";
            const summary = (data.reply || "").slice(0, 160);
            void fetch(`${API_BASE_URL}/api/v3/agents/${activeId}/activity`, {
              method: "POST",
              headers: getAuthHeaders(),
              body: JSON.stringify({ kind, summary }),
            }).catch(() => { /* best-effort */ });
          }
        } catch { /* noop */ }
      }
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const onClarifyRespond = async (decision: "yes" | "no" | "submit" | "cancel", fields?: Record<string, string>) => {
    if (!pendingClarify || isLoading) return;
    if (!session) {
      appendAssistantMessage("Please log in to continue.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/clarify/respond`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          clarification_id: pendingClarify.clarification_id,
          decision,
          fields: fields || undefined,
        }),
      });
      if (!res.ok) throw new Error(await parseApiError(res));

      const data: ChatResponse = await res.json();
      const activityItems = data.activity ?? [];
      if (activityItems.length > 0) {
        setActivityFeed((prev) => [...prev, ...activityItems]);
      }
      setClarifyFieldInput("");
      setMessages((prev) => {
        const next: ChatMessage[] = [...prev, { role: "assistant", content: data.reply, handledBy: data.handled_by ?? undefined, isFallback: data.is_fallback ?? undefined }];
        const replyIndex = next.length - 1;
        if (data.tool_result != null) {
          next.push({ role: "assistant", content: "", toolResult: data.tool_result });
        }
        if (data.kind === "clarify" && data.clarify) {
          setPendingClarify(data.clarify);
          setPendingClarifyMessageIndex(replyIndex);
        } else {
          setPendingClarify(null);
          setPendingClarifyMessageIndex(null);
        }
        if (data.pending_approval) {
          setPendingApproval(data.pending_approval);
          setPendingApprovalMessageIndex(replyIndex);
        }
        if (data.plan && data.plan.length > 0) {
          setPendingPlan(data.plan);
          setPendingPlanMessageIndex(replyIndex);
          setPendingPlanApprovals(buildInitialPlanApprovals(data.plan, autonomyMode));
        }
        return next;
      });
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const onResumeApproval = async (approved: boolean) => {
    if (!pendingApproval || isLoading) return;
    if (!session) {
      appendAssistantMessage("Please log in to continue approval.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/autonomy/resume`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          approval_token: pendingApproval.approval_token,
          approved,
        }),
      });
      if (!res.ok) throw new Error(await parseApiError(res));

      const data: ChatResponse = await res.json();
      const activityItems = data.activity ?? [];
      if (activityItems.length > 0) {
        setActivityFeed((prev) => [...prev, ...activityItems]);
      }
      setMessages((prev) => {
        const next: ChatMessage[] = [...prev, { role: "assistant", content: data.reply, handledBy: data.handled_by ?? undefined, isFallback: data.is_fallback ?? undefined }];
        const replyIndex = next.length - 1;
        if (data.tool_result != null) {
          next.push({ role: "assistant", content: "", toolResult: data.tool_result });
        }
        if (data.pending_approval) {
          setPendingApproval(data.pending_approval);
          setPendingApprovalMessageIndex(replyIndex);
        } else {
          setPendingApproval(null);
          setPendingApprovalMessageIndex(null);
        }
        return next;
      });
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const onApprove = async () => {
    if (!pendingToolCall || isLoading) return;
    if (!session) {
      appendAssistantMessage("Please log in to approve tool execution.");
      return;
    }
    setIsLoading(true);
    try {
      const isDraftTool = pendingToolCall.name === "gmail_create_draft";
      const argumentsToSend = isDraftTool
        ? { ...pendingToolCall.arguments, to: draftTo, subject: draftSubject, body: draftBody }
        : pendingToolCall.arguments;

      const res = await fetch(`${API_BASE_URL}/tools/execute`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ name: pendingToolCall.name, arguments: argumentsToSend }),
      });
      if (!res.ok) throw new Error(await parseApiError(res));

      const data: ExecuteToolResponse = await res.json();
      const resultObj = typeof data.result === "object" && data.result != null ? (data.result as Record<string, unknown>) : null;
      if (pendingToolCall.name === "gmail_create_draft" && resultObj) {
        const did = resultObj.draft_id;
        setLastDraftId(typeof did === "string" && did ? did : null);
      }
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "",
          toolResult: {
            ...(resultObj ?? {}),
            tool_name: pendingToolCall.name,
            ok: data.ok,
          },
        },
      ]);
      setPendingToolCall(null);
      setPendingToolMessageIndex(null);
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const onDeny = () => {
    if (!pendingToolCall || isLoading) return;
    setMessages((prev) => [...prev, { role: "assistant", content: "Action cancelled." }]);
    setPendingToolCall(null);
    setPendingToolMessageIndex(null);
  };

  const onRunPlan = async () => {
    if (!pendingPlan || pendingPlan.length === 0 || isLoading) return;
    if (!session) {
      appendAssistantMessage("Please log in to approve plan execution.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/plan/execute`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ plan: pendingPlan, approvals: pendingPlanApprovals, autonomy_mode: autonomyMode }),
      });
      if (!res.ok) throw new Error(await parseApiError(res));
      const data: ExecutePlanResponse = await res.json();
      setPendingPlanResults(data.steps);
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  const onDenyPlan = () => {
    if (!pendingPlan || isLoading) return;
    setMessages((prev) => [...prev, { role: "assistant", content: "Plan cancelled." }]);
    setPendingPlan(null);
    setPendingPlanMessageIndex(null);
    setPendingPlanApprovals({});
    setPendingPlanResults(null);
  };

  const onSendDraft = async () => {
    if (!lastDraftId || isLoading) return;
    if (!session) {
      appendAssistantMessage("Please log in to send a draft.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/tools/execute`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ name: "gmail_send_draft", arguments: { draft_id: lastDraftId } }),
      });
      if (!res.ok) throw new Error(await parseApiError(res));
      const data: ExecuteToolResponse = await res.json();
      const sendResultObj =
        typeof data.result === "object" && data.result !== null
          ? (data.result as Record<string, unknown>)
          : {};
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "",
          toolResult: { ...sendResultObj, tool_name: "gmail_send_draft", ok: data.ok },
        },
      ]);
      setLastDraftId(null);
    } catch (err) {
      appendAssistantError(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Resolve a streaming "Working on it…" placeholder into the real outcome once
  // the execution stream terminates (the true result arrives via SSE, not the
  // immediate ack). Updates the assistant turn tagged with this request_id.
  const resolveStreamReply = (requestId: string, finalText: string, ok: boolean) => {
    setMessages((prev) => prev.map((m) =>
      m.requestId === requestId && m.live
        ? { ...m,
            content: finalText && finalText.trim() ? finalText : m.content,
            live: false,
            isFallback: ok ? m.isFallback : true }
        : m));
  };

  return {
    messages,
    input,
    setInput,
    pendingToolCall,
    pendingToolMessageIndex,
    pendingPlan,
    pendingPlanMessageIndex,
    pendingPlanApprovals,
    setPendingPlanApprovals,
    pendingPlanResults,
    pendingApproval,
    pendingApprovalMessageIndex,
    pendingClarify,
    pendingClarifyMessageIndex,
    clarifyFieldInput,
    setClarifyFieldInput,
    activityFeed,
    autonomyMode,
    draftTo,
    setDraftTo,
    draftSubject,
    setDraftSubject,
    draftBody,
    setDraftBody,
    lastDraftId,
    setLastDraftId,
    isLoading,
    activeRequestId,
    resolveStreamReply,
    clearPendingState,
    onSend,
    onClarifyRespond,
    onResumeApproval,
    onApprove,
    onDeny,
    onRunPlan,
    onDenyPlan,
    onSendDraft,
  };
}
