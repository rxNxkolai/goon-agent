// Wave 8 — auto-detection helpers for WritingBlock auto-render.
// Pure functions, no React. Feed an assistant reply, get a structured block
// description back when content matches.

export type DetectedBlock =
  | { kind: "code"; lang?: string; body: string; before: string; after: string }
  | { kind: "email"; to?: string; subject?: string; body: string; before: string; after: string }
  | { kind: "plan"; body: string; before: string; after: string }
  | { kind: "social"; body: string; before: string; after: string }
  | { kind: "message"; body: string; before: string; after: string };

const FENCE_RE = /```([a-zA-Z0-9_+\-]*)\n([\s\S]+?)```/;
const EMAIL_HEADER_RE = /(?:^|\n)\s*(?:To|TO|to)\s*:\s*([^\n]+)\s*\n\s*(?:Subject|SUBJECT|subject)\s*:\s*([^\n]+)\n+([\s\S]+)$/;
const PLAN_HEADER_RE = /(?:^|\n)(?:Plan|Here(?:'s| is) (?:the |a |my )?plan)[:\.]\s*\n+([\s\S]+)$/i;

const SOCIAL_HINTS = [
  /^Tweet:\s*/i, /^Post:\s*/i, /^Caption:\s*/i, /^LinkedIn(?: post)?:\s*/i,
];

export function detectBlock(text: string): DetectedBlock | null {
  if (!text || text.length < 20) return null;

  // Triple-backtick code block — first match wins.
  const fence = FENCE_RE.exec(text);
  if (fence) {
    const start = fence.index;
    const end = start + fence[0].length;
    return {
      kind: "code",
      lang: fence[1] || undefined,
      body: fence[2].trim(),
      before: text.slice(0, start).trim(),
      after: text.slice(end).trim(),
    };
  }

  // Email — must have BOTH `To:` and `Subject:` headers.
  const email = EMAIL_HEADER_RE.exec(text);
  if (email) {
    return {
      kind: "email",
      to: email[1].trim(),
      subject: email[2].trim(),
      body: email[3].trim(),
      before: text.slice(0, email.index).trim(),
      after: "",
    };
  }

  // Plan — "Plan:" or "Here's the plan:" prefix followed by a body.
  const plan = PLAN_HEADER_RE.exec(text);
  if (plan && plan[1].length > 30) {
    return {
      kind: "plan",
      body: plan[1].trim(),
      before: text.slice(0, plan.index).trim(),
      after: "",
    };
  }

  // Social hints — short prefixed line, the rest is the post.
  for (const re of SOCIAL_HINTS) {
    const m = re.exec(text);
    if (m) {
      const after = text.slice(m[0].length).trim();
      if (after.length > 0 && after.length < 1500) {
        return { kind: "social", body: after, before: text.slice(0, m.index).trim(), after: "" };
      }
    }
  }

  return null;
}

// Minimal stable shape for a tool result that we'll want to wrap in FailureCard.
export type ToolResultLike = {
  ok?: boolean;
  tool_name?: string;
  summary?: string;
  error?: string;
  data?: Record<string, unknown> & { fallback_url?: string };
};

export function isFailedToolResult(res: unknown): res is ToolResultLike {
  if (!res || typeof res !== "object") return false;
  const r = res as ToolResultLike;
  if (r.ok === false) return true;
  if (typeof r.error === "string" && r.error.length > 0) return true;
  return false;
}

export function classifyToolFailure(res: ToolResultLike): { title: string; detail: string } {
  const tool = res.tool_name || "Action";
  const err = (res.error || res.summary || "").toString();
  const lower = err.toLowerCase();
  if (lower.includes("invalid_grant") || lower.includes("token expired") || lower.includes("oauth")) {
    return { title: "Gmail connection expired", detail: "Reconnect Gmail in Settings → Connections, then try again." };
  }
  if (lower.includes("not found") && tool.includes("open")) {
    return { title: `Couldn't open ${prettyApp(tool)}`, detail: "The native app wasn't found. I can open it in your browser instead." };
  }
  if (lower.includes("rate limit") || lower.includes("429")) {
    return { title: "Rate-limited", detail: "Too many requests for the moment. Try again in a few seconds." };
  }
  if (lower.includes("network") || lower.includes("offline") || lower.includes("ENOTFOUND")) {
    return { title: "Network unreachable", detail: "Couldn't reach the service. Check your connection and try again." };
  }
  if (lower.includes("approval")) {
    return { title: "Awaiting your approval", detail: "Open the Approval Center to allow or deny this action." };
  }
  return {
    title: `${tool} didn't complete`,
    detail: res.summary || "Something blocked that step. You can retry, switch to the browser, or report a bug.",
  };
}

function prettyApp(tool: string): string {
  // "computer.open_app(\"spotify\")" → "spotify"
  const m = tool.match(/(?:open|launch|start)[_-]?(?:app)?[_(\s'"]+([a-zA-Z0-9 _-]+)/i);
  if (m) return m[1].trim();
  return tool.replace(/[_.]/g, " ");
}
