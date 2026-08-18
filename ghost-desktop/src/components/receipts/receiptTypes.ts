/**
 * receiptTypes — shared types for the ReceiptHero feature.
 *
 * These mirror the backend receipt schema (receipt_builder.py v1) precisely.
 * All fields are optional/nullable; the UI renders gracefully on thin receipts.
 * No fabricated data: `evidence.verdict` and `evidence.supports_success_claim`
 * are the ONLY authoritative success signals — never infer success from status alone.
 */

export interface ReceiptEvidence {
  verdict?: "verified_success" | "verified_no_success" | "insufficient_evidence";
  supports_success_claim?: boolean;
  signals?: string[];
  executed?: boolean;
}

export interface ReceiptActions {
  attempted?: Array<{ ts: number; message: string }>;
  completed?: Array<{ ts: number; message: string }>;
  tools_used?: string[];
}

export interface ReceiptApprovalFeedback {
  action_type?: string | null;
  decision?: string | null;
  note?: string;
}

export interface ReceiptApprovals {
  requested?: number;
  granted?: number;
  denied?: number;
  pending?: number;
  feedback?: ReceiptApprovalFeedback[];
}

export interface ReceiptExecution {
  executed?: boolean;
  browser_status?: string | null;
  sent?: boolean;
  send_blocked_reason?: string | null;
}

export interface ReceiptTokensAndCost {
  calls?: number;
  total_tokens_estimated?: number;
  estimated_cost_usd?: number;
  estimated?: boolean;
  budget_remaining_usd?: number | null;
}

export interface ReceiptModel {
  tier?: Record<string, unknown>;
  provider_reply_observed?: boolean;
  estimated?: boolean;
}

export interface ReceiptPrivacy {
  privacy_level?: "normal" | "private" | "highly_sensitive" | null;
  classification_reason?: string[];
  provider_selected?: string | null;
  local_required?: boolean;
  cloud_fallback_approved?: boolean;
  blocked?: boolean;
  secrets_detected?: boolean;
}

export interface ReceiptDraft {
  kind?: "email_draft" | "calendar_proposal";
  to?: string;
  subject?: string;
  body?: string;
  title?: string;
  when?: string;
  attendees?: string[];
  sent?: boolean;
  send_blocked_reason?: string;
}

export interface ReceiptPaymentPolicy {
  execution_enabled?: boolean;
  applied?: boolean;
}

export interface ReceiptError {
  ts: number;
  message: string;
}

export interface HeroReceipt {
  task_id: string;
  session_id?: string | null;
  created_at?: number | null;
  updated_at?: number | null;
  finished_at?: number | null;
  request?: {
    goal?: string;
    title?: string;
    project_id?: string | null;
    autonomy_mode?: string | null;
  };
  model?: ReceiptModel;
  tokens_and_cost?: ReceiptTokensAndCost;
  actions?: ReceiptActions;
  approvals?: ReceiptApprovals;
  blocked?: Array<{ ts: number; message: string }>;
  memory_writes?: Array<{ ts: number; message: string }>;
  execution?: ReceiptExecution;
  draft?: ReceiptDraft | null;
  payment_policy?: ReceiptPaymentPolicy;
  privacy?: ReceiptPrivacy | null;
  errors?: ReceiptError[];
  evidence?: ReceiptEvidence;
  final_status?: string | null;
  status_reason?: string | null;
  result_summary?: string | null;
  error_message?: string | null;
  schema_version?: number;
  generated_at?: number;
  durable?: boolean;
}
