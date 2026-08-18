/**
 * taskRisk.ts — Vance risk classifier.
 *
 * Three tiers. These drive the approval engine and the badge on every
 * approval / tool-call surface. Classification is primarily by tool name
 * and falls back to a conservative MEDIUM for anything unknown.
 */

export type RiskLevel = "low" | "medium" | "high";

export type RiskConfig = {
  label: string;
  color: string;     // CSS var or hex
  bg: string;        // subtle background
  border: string;    // border color
  blurb: string;     // one-line description shown in Approval cards
  shortLabel: string;
};

export const RISK_CONFIG: Record<RiskLevel, RiskConfig> = {
  low: {
    label: "Low risk",
    shortLabel: "Low",
    color: "var(--color-ghost-success)",
    bg: "var(--color-ghost-success-bg)",
    border: "rgba(109,184,122,0.28)",
    blurb: "Read-only. Nothing changes outside of Vance.",
  },
  medium: {
    label: "Medium risk",
    shortLabel: "Medium",
    color: "var(--color-ghost-accent)",
    bg: "var(--color-ghost-accent-subtle)",
    border: "rgba(200,168,122,0.32)",
    blurb: "Browses the web or drafts something you can review before sending.",
  },
  high: {
    label: "High risk",
    shortLabel: "High",
    color: "var(--color-ghost-warning)",
    bg: "var(--color-ghost-warning-bg)",
    border: "rgba(212,169,106,0.36)",
    blurb: "Changes the real world — sends, deletes, buys, or modifies files.",
  },
};

/** Tool → risk mapping. Keep in sync with backend `autonomy/tool_registry.py`. */
const LOW_TOOLS = new Set<string>([
  "browser.extract", "browser.screenshot", "browser.wait", "browser.get-text", "browser.get-title", "browser.get-url", "browser.get-value",
  "gmail_list_messages", "calendar_list_events", "list_notes", "search_notes",
  "computer.observe", "computer.capture", "computer.find_element",
  "file.read", "list_windows",
  "echo",
]);

const HIGH_TOOLS = new Set<string>([
  "gmail_send_email", "gmail_send_draft",
  "browser.submit",
  "file.write", "file.move", "file.rename",
  "calendar_create_event",
  "computer.act_on_screen",     // vision-driven click chain
  "desktop.hotkey",              // arbitrary keystroke chain
]);

/** Classify a tool by name. Falls back to MEDIUM. */
export function classifyTool(toolName?: string | null): RiskLevel {
  if (!toolName) return "medium";
  const normalized = toolName.trim().toLowerCase();

  if (LOW_TOOLS.has(normalized)) return "low";
  if (HIGH_TOOLS.has(normalized)) return "high";

  // Heuristics for anything the explicit sets don't cover
  if (/send|delete|remove|drop|payment|purchase|buy|charge|transfer/.test(normalized)) return "high";
  if (/read|get|list|search|view|observe|capture|screenshot|extract/.test(normalized)) return "low";
  return "medium";
}

/** Classify based on a free-form user prompt. Used when we haven't seen a tool call yet. */
export function classifyPrompt(prompt: string): RiskLevel {
  const p = prompt.toLowerCase();
  if (/send (an? )?email|buy|purchase|book|delete|move .* to|wire|pay/.test(p)) return "high";
  if (/draft|schedule|create|go to|search|find|navigate|fill/.test(p)) return "medium";
  return "low";
}

/** Should Vance auto-execute this risk level given the user's autonomy mode? */
export function shouldAutoExecute(
  risk: RiskLevel,
  autonomyMode: "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM" | "POWER" | string,
): boolean {
  if (autonomyMode === "ASK_ALWAYS") return false;
  if (autonomyMode === "POWER") return risk !== "high"; // even Power asks for HIGH
  if (autonomyMode === "AUTO_MEDIUM") return risk !== "high";
  if (autonomyMode === "AUTO_SAFE") return risk === "low";
  return false;
}
