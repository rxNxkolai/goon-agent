export type Role = "user" | "assistant";

export type ChatMessage = {
  role: Role;
  content: string;
  toolResult?: unknown;
};

export type ToolCall = {
  name: string;
  arguments: Record<string, unknown>;
};

export type PlanRisk = "safe" | "medium" | "high";

export type PlanStep = {
  id: string;
  title: string;
  tool_name: string;
  arguments: Record<string, unknown>;
  risk: PlanRisk;
  requires_approval: boolean;
};

export type AutonomyMode = "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM";

export type ChatResponse = {
  reply: string;
  request_id?: string | null;
  kind?: "normal" | "plan" | "approval" | "clarify";
  tool_call?: ToolCall | null;
  plan?: PlanStep[] | null;
  tool_result?: Record<string, unknown> | null;
  pending_approval?: PendingApproval | null;
  activity?: ActivityItem[] | null;
  clarify?: ClarifyPayload | null;
  handled_by?: string | null;
  is_fallback?: boolean | null;
};

export type PendingApproval = {
  approval_token: string;
  tool_name: string;
  risk: "high";
  summary: string;
  payload_preview: Record<string, unknown>;
  expires_at: string;
};

export type ActivityItem = {
  type: string;
  message: string;
};

export type ClarifyPayload = {
  kind: "clarify";
  clarification_id: string;
  message: string;
  proposal_summary: string;
  missing_fields: string[];
  field_types?: Record<string, string> | null;
  proposal_preview?: Record<string, unknown> | null;
};

export type ExecuteToolResponse = {
  ok: boolean;
  result: unknown;
};

export type PlanExecutionStepResult = {
  id: string;
  tool_name: string;
  status: "done" | "skipped" | "failed";
  result?: Record<string, unknown> | null;
  error?: unknown;
};

export type ExecutePlanResponse = {
  steps: PlanExecutionStepResult[];
};

export type GoogleStatusResponse = {
  connected: boolean;
  expires_at: string | null;
  scope: string | null;
  account_email?: string | null;
  reason?: string | null;
};

export type AutonomyExecuteResponse = ChatResponse & {
  activity?: ActivityItem[];
};

// -- Enhanced types for v2 architecture --

export type ToolResultSummary = {
  tool_name: string;
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
};

export type SafetyCheckResult = {
  allowed: boolean;
  violations: string[];
  warnings: string[];
  approval_required: boolean;
  approval_reason: string;
};

export type ExecutionTimelineItem = {
  type: string;
  message: string;
  timestamp?: string;
  tool_name?: string;
  request_id?: string;
};

export type RiskLevel = "safe" | "medium" | "high" | "critical";

export type ActionStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "skipped"
  | "waiting_approval"
  | "cancelled";

// -- Browser result types --

export type BrowserToolResult = {
  ok: boolean;
  summary?: string;
  data?: {
    url?: string;
    current_url?: string;
    title?: string;
    page_title?: string;
    screenshot_url?: string;
    screenshot_id?: string;
    screenshot_path?: string;
    text?: string;
    html?: string;
    items?: Array<Record<string, unknown>>;
    count?: number;
    selector?: string;
    truncated?: boolean;
    status_code?: number;
    session_id?: string;
    state?: string;
    filled?: boolean;
    typed?: boolean;
    submitted?: boolean;
    [key: string]: unknown;
  };
  error?: string;
};

// -- Computer result types --

export type ComputerToolResult = {
  ok: boolean;
  summary?: string;
  data?: {
    screenshot_url?: string;
    screenshot_path?: string;
    screen_size?: { width: number; height: number };
    region?: { x: number; y: number; width: number; height: number };
    x?: number;
    y?: number;
    from_x?: number;
    from_y?: number;
    to_x?: number;
    to_y?: number;
    button?: string;
    clicks?: number;
    keys?: string;
    char_count?: number;
    amount?: number;
    direction?: string;
    waited_ms?: number;
    duration_ms?: number;
    retry_count?: number;
    [key: string]: unknown;
  };
  error?: string;
};

// -- Streaming event types --

export type StreamEventType =
  | "workflow_started"
  | "workflow_completed"
  | "workflow_failed"
  | "step_started"
  | "step_succeeded"
  | "step_failed"
  | "step_retrying"
  | "step_waiting_approval"
  | "step_cancelled"
  | "screenshot_available"
  | "browser_state_updated"
  | "computer_state_updated"
  | "heartbeat";

export type StreamEvent = {
  event_id: string;
  timestamp: number;
  event_type: StreamEventType;
  request_id: string;
  user_id: string;
  workflow_id: string;
  step_id: string;
  tool_name: string;
  summary: string;
  status: string;
  risk: string;
  retry_count: number;
  screenshot_url: string;
  current_url: string;
  page_title: string;
  step_index: number;
  total_steps: number;
  metadata: Record<string, unknown>;
};
