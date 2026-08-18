/**
 * overlayPayload — pure, testable helpers for the Vance desktop overlay.
 *
 * The overlay renderer (VanceOverlay.tsx) is verified via build + Playwright
 * (the project's vitest runs in a node env with no jsdom / testing-library, per
 * vitest.config.ts). To keep real unit coverage on the build gate, the parts of
 * the overlay that are pure logic live here and are tested in overlayPayload.test.ts.
 *
 * House style: no em dashes. Commas, colons, periods only.
 */

/** A model the overlay can switch between. Mirrors useSettings.MODELS shape. */
export interface OverlayModelOption {
  id: string;
  name: string;
  provider: string;
  tier: string;
}

/** An agent the overlay can route to. Mirrors a subset of the Agents API. */
export interface OverlayAgentOption {
  id: string;
  name: string;
  role?: string;
}

/** A slash-command hint shown when the prompt starts with "/". */
export interface OverlaySlashHint {
  token: string;
  label: string;
}

/** The fields the overlay gathers before sending. */
export interface OverlaySendInput {
  prompt: string;
  /** Selected model id, or null for backend default. */
  model: string | null;
  /** Selected model provider, or null. */
  provider: string | null;
  /** Selected agent, or null for auto-routing. */
  agent: OverlayAgentOption | null;
  /** Base64 data URL of the captured screen, when "include screen" is on. */
  screenB64: string | null;
  /** Attached files, already read into { filename, content_text? } metadata. */
  files: OverlayAttachmentMeta[];
}

/** Attachment metadata, mirrors the /chat attachments contract in useChat.ts. */
export interface OverlayAttachmentMeta {
  filename: string;
  content_type: string;
  size_bytes: number;
  content_text?: string | null;
}

/**
 * Default model set, used only as a fallback when the real MODELS list from
 * useSettings cannot be imported in a given context. The overlay prefers the
 * real list. Kept small and sensible.
 * TODO(T2c): the overlay imports the real MODELS from useSettings; this is the
 * defensive fallback only.
 */
export const OVERLAY_DEFAULT_MODELS: OverlayModelOption[] = [
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", provider: "anthropic", tier: "balanced" },
  { id: "gpt-4o-mini", name: "GPT-4o Mini", provider: "openai", tier: "fast" },
];

/**
 * The static slash-command hint list. This is an affordance only for now: it
 * shows the user what is available. The real command registry lives in
 * useSlashCommands.ts and is wired into the full composer.
 * TODO(T2c): wire the live useSlashCommands registry into the overlay palette.
 */
export const OVERLAY_SLASH_HINTS: OverlaySlashHint[] = [
  { token: "/model", label: "Switch the model for this message" },
  { token: "/agent", label: "Route to a specific agent" },
  { token: "/screen", label: "Include a snapshot of your screen" },
  { token: "/clear", label: "Clear the prompt" },
];

/**
 * Return the slash hints that match what the user has typed so far. When the
 * text is exactly "/" all hints show; when it is "/mo" only matching tokens show.
 * Returns an empty array when the text does not begin a slash command.
 */
export function matchSlashHints(text: string, hints: OverlaySlashHint[] = OVERLAY_SLASH_HINTS): OverlaySlashHint[] {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/")) return [];
  // Only show hints while typing the command itself (before the first space).
  if (trimmed.includes(" ")) return [];
  const q = trimmed.toLowerCase();
  return hints.filter((h) => h.token.toLowerCase().startsWith(q));
}

/**
 * Build the POST /chat body from the gathered overlay input. Mirrors the
 * payload shape assembled in useChat.ts (message, model_selection, attachments)
 * and adds screen_b64 for the screen-aware overlay path.
 *
 * The backend treats unknown keys leniently; screen_b64 is additive.
 */
export function buildOverlayChatPayload(input: OverlaySendInput, requestId: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    message: input.prompt.trim(),
    request_id: requestId,
    // Overlay is a quick-ask surface: confirm before acting, like the app default.
    autonomy_mode: "ASK_ALWAYS",
    source: "overlay",
  };

  if (input.model || input.provider) {
    payload.model_selection = {
      provider: input.provider ?? null,
      model: input.model ?? null,
    };
  }

  if (input.agent) {
    payload.agent_context = {
      id: input.agent.id,
      name: input.agent.name,
      role: input.agent.role ?? "custom",
    };
  }

  if (input.screenB64) {
    payload.screen_b64 = input.screenB64;
  }

  if (input.files.length > 0) {
    payload.attachments = input.files;
  }

  return payload;
}

/** True when there is something worth sending (a prompt, a file, or a screen). */
export function canSendOverlay(input: { prompt: string; files: ReadonlyArray<unknown>; screenB64: string | null }): boolean {
  return Boolean(input.prompt.trim()) || input.files.length > 0 || Boolean(input.screenB64);
}

/** Generate a request id without depending on crypto being present. */
export function genOverlayRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ovl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
