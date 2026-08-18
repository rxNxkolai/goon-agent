/**
 * errorCopy — the one place that turns any failure into calm, honest,
 * actionable copy in Vance's voice.
 *
 * Principles (house style):
 *   • Friendly + human: short title, one plain line, a concrete next step.
 *   • Honest: never hide a failure, never imply success. Friendly is not fake.
 *   • Actionable: every common case maps to a clear thing the user can do.
 *   • No em dashes anywhere. Commas, colons, periods only.
 *
 * Usage:
 *   // Single string (hooks, toasts, inline error state):
 *   const text = friendlyError(err, "context");
 *   const text = friendlyError(res.status, "context");
 *
 *   // Structured (views that need title/message/hint separately):
 *   const { title, message, hint } = friendlyErrorStructured(err, "context");
 */

export interface FriendlyError {
  /** Short, calm headline. */
  title: string;
  /** One plain-English line explaining what happened. */
  message: string;
  /** A concrete next step, when there is one. */
  hint?: string;
}

/**
 * Stable, machine-checkable reason strings the backend (or a hook) may throw
 * or surface. Detected case-insensitively as substrings so a longer raw
 * message that contains the token still maps correctly.
 */
const REASON_MAP: Record<string, FriendlyError> = {
  no_model_available: {
    title: "This needs a model",
    message: "Vance does not have a model to think with yet.",
    hint: "Add a model key in Settings, or switch on a free local one.",
  },
  needs_model: {
    title: "This needs a model",
    message: "That request needs a model and none is set up.",
    hint: "Add a model key in Settings, or use a free local one.",
  },
  rate_limit_exceeded: {
    title: "You've hit your model provider's rate limit",
    message: "The model provider is asking Vance to slow down for a moment.",
    hint: "Wait a moment and try again, or switch to your local model in Settings.",
  },
  quota_exceeded: {
    title: "Your model provider quota is used up",
    message: "This key has reached its limit with the model provider.",
    hint: "Check your plan with the provider, or switch to your local model in Settings.",
  },
  insufficient_quota: {
    title: "Your model provider quota is used up",
    message: "This key has no quota left with the model provider.",
    hint: "Add credit or check your plan with the provider, or switch to your local model in Settings.",
  },
  runtime_unavailable: {
    title: "The engine is not ready",
    message: "Vance's local engine is not available right now.",
    hint: "Give it a few seconds and retry, or restart Vance.",
  },
  ollama_unreachable: {
    title: "The local model is asleep",
    message: "Vance can't reach the local model on your machine.",
    hint: "Make sure Ollama is running, then retry. Or add a model key in Settings.",
  },
  invalid_key: {
    title: "That key didn't work",
    message: "The model key was rejected, so Vance couldn't sign in to the model.",
    hint: "Check the key in Settings, then try again.",
  },
  not_configured: {
    title: "Not connected yet",
    message: "This isn't set up yet, so there's nothing to run.",
    hint: "Connect it first in Settings, Connections.",
  },
  fetch_failed: {
    title: "Vance can't reach its engine",
    message: "Vance runs on your machine and may still be starting up.",
    hint: "Give it a few seconds and retry, or restart Vance.",
  },
  session_expired: {
    title: "Please sign in again",
    message: "Your session expired.",
    hint: "Sign in again to pick up where you left off.",
  },
  not_authenticated: {
    title: "Please sign in again",
    message: "Vance couldn't confirm you're signed in.",
    hint: "Sign in again, then retry.",
  },
};

const NETWORK: FriendlyError = {
  title: "Vance can't reach its engine yet",
  message: "It runs on your machine and may still be starting up.",
  hint: "Give it a few seconds and retry, or restart Vance.",
};

const TIMEOUT: FriendlyError = {
  title: "That took longer than expected",
  message: "Vance didn't get an answer back in time.",
  hint: "Try again. If it keeps happening, restart Vance.",
};

const TIMEOUT_LOCAL: FriendlyError = {
  title: "That took longer than expected",
  message: "The local model can be slow on the first run.",
  hint: "Try again, or add a faster model key in Settings.",
};

const UNAUTHORIZED: FriendlyError = {
  title: "Please sign in again",
  message: "Your session expired.",
  hint: "Sign in again to pick up where you left off.",
};

const RATE_LIMITED: FriendlyError = {
  title: "You've hit your model provider's rate limit",
  message: "The model provider is busy or this key is at its limit right now.",
  hint: "Wait a moment and try again, or switch to your local model in Settings.",
};

const SERVER: FriendlyError = {
  title: "Vance hit a snag on that one",
  message: "Something on the engine side went wrong.",
  hint: "Try again in a moment.",
};

const GENERIC: FriendlyError = {
  title: "Vance hit a snag",
  message: "Something went wrong on that one.",
  hint: "Try again.",
};

// ── Detectors ────────────────────────────────────────────────────────────

function rawText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    if (typeof o.message === "string") return o.message;
    if (typeof o.detail === "string") return o.detail;
    if (typeof o.error === "string") return o.error;
  }
  return String(err ?? "");
}

function isNetworkError(err: unknown, raw: string): boolean {
  if (err instanceof TypeError) return true;
  return /failed to fetch|networkerror|econn|network request failed|load failed|fetch.?failed/i.test(
    raw,
  );
}

function isTimeout(err: unknown, raw: string): boolean {
  const name = err instanceof Error ? err.name : "";
  if (name === "AbortError") return true;
  if (err instanceof DOMException && err.name === "AbortError") return true;
  return /timed out|timeout|didn't respond in time|did not respond in time|aborted/i.test(raw);
}

/** Pull an HTTP status from a Response, a number, or a "status 4xx" string. */
function detectStatus(err: unknown, raw: string): number | null {
  // Direct numeric HTTP status (e.g. res.status passed straight in).
  if (typeof err === "number" && err >= 100 && err < 600) return err;
  if (typeof Response !== "undefined" && err instanceof Response) return err.status;
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    if (typeof o.status === "number") return o.status;
  }
  const m = raw.match(/\b(?:status|http)\s*[:#]?\s*(\d{3})\b/i);
  if (m) return parseInt(m[1]!, 10);
  return null;
}

function matchReason(raw: string): FriendlyError | null {
  const norm = raw.toLowerCase();
  for (const key of Object.keys(REASON_MAP)) {
    // Match both snake_case and dashed variants (e.g. "fetch-failed").
    const dashed = key.replace(/_/g, "-");
    if (norm.includes(key) || norm.includes(dashed)) {
      return REASON_MAP[key]!;
    }
  }
  return null;
}

/**
 * Map any thrown value, numeric HTTP status, or Response into a structured
 * FriendlyError. Used by views that need title/message/hint separately.
 *
 * @param context  Free-form caller tag. "local" (or a message that names
 *                  the local model) nudges timeout copy toward the
 *                  "local model can be slow" variant.
 */
export function friendlyErrorStructured(
  err: unknown,
  context?: string,
): FriendlyError {
  const raw = rawText(err);
  const ctx = (context ?? "").toLowerCase();
  const looksLocal = ctx.includes("local") || /local model|ollama/i.test(raw);

  // 1) Network / offline first — this is the most common local-engine case.
  if (isNetworkError(err, raw)) return NETWORK;

  // 2) Timeout / abort.
  if (isTimeout(err, raw)) return looksLocal ? TIMEOUT_LOCAL : TIMEOUT;

  // 3) Known reason strings (backend codes, hook fallbacks).
  const reason = matchReason(raw);
  if (reason) return reason;

  // 4) HTTP status (accepts a bare number directly, e.g. res.status).
  const status = detectStatus(err, raw);
  if (status !== null) {
    if (status === 401 || status === 403) return UNAUTHORIZED;
    if (status === 429) return RATE_LIMITED;
    if (status >= 500) return SERVER;
  }

  // 5) Calm generic fallback — honest about failing, offers a retry.
  return GENERIC;
}

/**
 * Map any thrown value, numeric HTTP status, or Response into a single
 * calm string: "Title. Message Hint". This is the primary export used by
 * hooks (which store `error: string | null`) and toasts.
 *
 * @param err      Anything thrown, a bare HTTP status number (e.g. res.status),
 *                  or a Response.
 * @param context  Free-form caller tag passed through to copy selection.
 */
export function friendlyError(err: unknown, context?: string): string {
  const { title, message, hint } = friendlyErrorStructured(err, context);
  const parts = [title.endsWith(".") ? title : `${title}.`, message];
  if (hint) parts.push(hint);
  return parts.join(" ");
}

/**
 * Alias kept for call sites that prefer the old name.
 * Identical to friendlyError.
 */
export function toFriendly(err: unknown, context?: string): string {
  return friendlyError(err, context);
}
