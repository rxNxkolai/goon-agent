/**
 * backendErrors — typed error parsing and friendly message mapping.
 *
 * Backend returns error bodies shaped as:
 *   { error: { code, message, remediation?, retry_after_s? } }
 *
 * Known codes:
 *   google_auth_expired         → prompt Gmail reconnect
 *   gmail_rate_limit_exceeded   → show retry countdown
 *   cost_cap_exceeded           → surface cost-cap settings link
 *   google_scope_insufficient   → prompt Gmail reconnect with scope note
 */

export type KnownErrorCode =
  | "google_auth_expired"
  | "gmail_rate_limit_exceeded"
  | "cost_cap_exceeded"
  | "google_scope_insufficient"
  | "rate_limit_exceeded"
  | "quota_exceeded"
  | "insufficient_quota";

export interface BackendErrorPayload {
  code: string;
  message: string;
  remediation?: string;
  retry_after_s?: number;
}

export interface ParsedBackendError {
  code: string;
  raw: string;
  friendly: string;
  cta: string;
  /** For rate-limit errors: seconds until auto-retry */
  retryAfterS?: number;
  /** If true, open SessionCenter with Gmail row highlighted */
  openSessionCenter?: boolean;
  /** If true, navigate to Settings > Models */
  openModels?: boolean;
}

const UNKNOWN_FALLBACK: Omit<ParsedBackendError, "code" | "raw"> = {
  friendly: "Something went wrong. Please try again.",
  cta: "Retry",
};

const CODE_MAP: Record<
  KnownErrorCode,
  (
    payload: BackendErrorPayload
  ) => Omit<ParsedBackendError, "code" | "raw">
> = {
  google_auth_expired: () => ({
    friendly: "Your Gmail session expired.",
    cta: "Reconnect Gmail",
    openSessionCenter: true,
  }),

  gmail_rate_limit_exceeded: (p) => ({
    friendly: `Gmail is limiting requests. Retrying in ${p.retry_after_s ?? "a few"}s.`,
    cta: "Dismiss",
    retryAfterS: p.retry_after_s,
  }),

  cost_cap_exceeded: (p) => {
    // Try to extract the dollar amount from the raw message
    const match = p.message.match(/\$[\d.]+/);
    const amount = match ? match[0] : "your";
    return {
      friendly: `Triage paused: hit ${amount} cost cap. Raise limit in Settings > Models.`,
      cta: "Open Settings",
      openModels: true,
    };
  },

  google_scope_insufficient: () => ({
    friendly: "Reconnect Gmail to grant full triage access.",
    cta: "Reconnect Gmail",
    openSessionCenter: true,
  }),

  // Model-provider rate limit (HTTP 429 from the provider). Never blame the
  // user. Offer the local model as the immediate escape hatch.
  rate_limit_exceeded: (p) => ({
    friendly: p.retry_after_s
      ? `You've hit your model provider's rate limit. Try again in ${p.retry_after_s}s, or switch to your local model in Settings.`
      : "You've hit your model provider's rate limit. Wait a moment and try again, or switch to your local model in Settings.",
    cta: "Open Settings",
    retryAfterS: p.retry_after_s,
    openModels: true,
  }),

  // Provider quota exhausted (no credit / plan limit reached).
  quota_exceeded: () => ({
    friendly:
      "Your model provider quota is used up. Check your plan with the provider, or switch to your local model in Settings.",
    cta: "Open Settings",
    openModels: true,
  }),

  insufficient_quota: () => ({
    friendly:
      "Your model provider quota is used up. Add credit or switch to your local model in Settings.",
    cta: "Open Settings",
    openModels: true,
  }),
};

/**
 * Attempt to parse a fetch Response body as a BackendErrorPayload.
 * Returns null if the body does not match the expected shape.
 */
export async function parseBackendError(
  res: Response
): Promise<ParsedBackendError | null> {
  let body: unknown;
  try {
    body = await res.clone().json();
  } catch {
    return null;
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("error" in body) ||
    typeof (body as Record<string, unknown>).error !== "object"
  ) {
    return null;
  }

  const err = (body as { error: BackendErrorPayload }).error;
  if (!err.code) return null;

  return mapErrorCode(err);
}

/**
 * Build a ParsedBackendError from a raw payload object.
 */
export function mapErrorCode(payload: BackendErrorPayload): ParsedBackendError {
  const handler = CODE_MAP[payload.code as KnownErrorCode];
  const mapped = handler ? handler(payload) : UNKNOWN_FALLBACK;
  return {
    code: payload.code,
    raw: payload.message,
    ...mapped,
  };
}

/**
 * Convenience: parse an error from a plain JS Error or unknown throw.
 * Used when the caller has already caught and doesn't have a Response.
 */
export function parseThrown(err: unknown): ParsedBackendError {
  const message =
    err instanceof Error ? err.message : String(err ?? "Unknown error");
  return {
    code: "unknown",
    raw: message,
    ...UNKNOWN_FALLBACK,
  };
}
