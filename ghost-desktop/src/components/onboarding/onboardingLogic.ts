/**
 * onboardingLogic — pure, testable helpers for the workforce onboarding flow.
 *
 * Kept free of React and DOM so it can be unit-tested under vitest's node env
 * (the suite only includes src/**\/*.test.ts). The component
 * (WorkforceOnboarding.tsx) imports these and stays focused on rendering +
 * wiring the real backend.
 *
 * House style: no em dashes. Honest copy only.
 */

import type { Personality, Tone } from "../../lib/identity/types";

// ── A "vibe" the user can pick during identity setup ─────────────────────────
// A vibe maps 1:1 to an existing free personality + the theme that matches its
// world, so picking one both writes the persona voice (into PERSONA.md) and can
// apply a matching theme. We only surface the free vibes here so onboarding is
// never gated.

export interface Vibe {
  /** matches a Personality.id in lib/identity/personalities.ts */
  personalityId: string;
  /** matches a ThemeId in lib/themes/presets.ts */
  themeId: string;
  /** short label shown on the chip */
  label: string;
  /** one-line description of the vibe */
  blurb: string;
}

/** The free vibes offered at first run. Order is intentional: calm first. */
export const ONBOARDING_VIBES: Vibe[] = [
  { personalityId: "vance",     themeId: "vance",   label: "Calm and precise", blurb: "Direct, unhurried, leads with the result." },
  { personalityId: "studio",    themeId: "studio",  label: "Hands-on maker",   blurb: "Upbeat and practical, momentum first." },
  { personalityId: "curator",   themeId: "library", label: "Considered",       blurb: "Measured, tasteful, exact." },
  { personalityId: "night-owl", themeId: "night",   label: "Sharp after dark", blurb: "Crisp, a little wry, never sleepy." },
  { personalityId: "gardener",  themeId: "garden",  label: "Warm and steady",  blurb: "Patient, reassuring, small steps." },
];

// ── Workflow capture ─────────────────────────────────────────────────────────

export interface Workflow {
  /** stable id for list keys */
  id: string;
  /** the user's own words for what they want Vance to handle */
  text: string;
}

/** Clamp + trim a free-text workflow. Empty after trim returns null. */
export function normalizeWorkflow(raw: string): string | null {
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > 280 ? t.slice(0, 280) : t;
}

/** Hard cap on captured workflows. Three is a calm, complete first run. */
export const MAX_WORKFLOWS = 3;

/**
 * Commit a typed line into the workflow list, reusing the same rules the
 * "+ Add" button uses. Pure so both the Add button AND the Next handler can
 * call it: a typed-but-not-added workflow is never silently dropped when the
 * user advances.
 *
 * Returns the next list (a NEW array when something was added) plus whether an
 * add happened, so the caller can clear its input only on a real commit.
 *
 * No-ops (returns the same list reference, added: false) when the text is empty
 * after normalizing, when the list is already at MAX_WORKFLOWS, or when the
 * exact same text is already captured (case-insensitive), so Add and Next never
 * create a duplicate.
 */
export function commitWorkflow(
  list: Workflow[],
  raw: string,
): { next: Workflow[]; added: boolean } {
  const text = normalizeWorkflow(raw);
  if (!text) return { next: list, added: false };
  if (list.length >= MAX_WORKFLOWS) return { next: list, added: false };
  const dupe = list.some((w) => w.text.toLowerCase() === text.toLowerCase());
  if (dupe) return { next: list, added: false };
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return { next: [...list, { id, text }], added: true };
}

// ── Proposed team ────────────────────────────────────────────────────────────
// This is a CLIENT-SIDE PREVIEW only. It does not pretend to be the backend's
// plan: the real roles come from POST /api/v3/workforce, which decomposes the
// objective deterministically. We show this preview so the user sees a tailored
// team before they commit, and the labels we use are the same role vocabulary
// the workforce uses (researcher / writer / operator / analyst / coordinator).

export interface ProposedRole {
  role: string;
  title: string;
  goal: string;
}

const RESEARCHER: ProposedRole = {
  role: "researcher",
  title: "Researcher",
  goal: "Gather the facts and sources this needs.",
};
const WRITER: ProposedRole = {
  role: "writer",
  title: "Writer",
  goal: "Turn the work into a clear, finished draft.",
};
const OPERATOR: ProposedRole = {
  role: "operator",
  title: "Operator",
  goal: "Do the hands-on steps on your computer and tools.",
};
const ANALYST: ProposedRole = {
  role: "analyst",
  title: "Analyst",
  goal: "Sort the inputs and pull out what matters.",
};
const COORDINATOR: ProposedRole = {
  role: "coordinator",
  title: "Coordinator",
  goal: "Keep the team on track and assemble the result.",
};

/** Keyword buckets that nudge which specialists a workflow gets. */
const OPERATOR_HINTS = /\b(file|files|folder|download|organi[sz]e|clean|rename|move|open|app|desktop|screenshot|install|backup|sort)\b/i;
const WRITER_HINTS = /\b(write|draft|email|reply|post|blog|message|summari[sz]e|note|notes|content|copy|document|report|memo)\b/i;
const RESEARCH_HINTS = /\b(research|find|search|look up|compare|gather|source|sources|read|learn|investigate|market|competitor)\b/i;
const DATA_HINTS = /\b(data|spreadsheet|csv|numbers|analy[sz]e|track|metric|metrics|chart|table|expense|invoice|budget)\b/i;

/**
 * Propose a tailored team for one workflow. Deterministic so the same text
 * always yields the same preview. Always returns 2 to 4 roles, led by a
 * coordinator only when the work clearly spans several specialists.
 */
export function proposeTeam(workflowText: string): ProposedRole[] {
  const t = workflowText.toLowerCase();
  const roles: ProposedRole[] = [];

  const wantsResearch = RESEARCH_HINTS.test(t);
  const wantsWrite = WRITER_HINTS.test(t);
  const wantsOperate = OPERATOR_HINTS.test(t);
  const wantsData = DATA_HINTS.test(t);

  if (wantsResearch) roles.push(RESEARCHER);
  if (wantsData) roles.push(ANALYST);
  if (wantsWrite) roles.push(WRITER);
  if (wantsOperate) roles.push(OPERATOR);

  // Sensible default when nothing matched: a small research + write pair, the
  // most common "get something done" shape.
  if (roles.length === 0) {
    roles.push(RESEARCHER, WRITER);
  }

  // A single specialist is thin for a "team". Pair a lone researcher with a
  // writer, and a lone operator with a researcher, so the preview always looks
  // like real collaboration.
  if (roles.length === 1) {
    if (roles[0].role === "operator") roles.unshift(RESEARCHER);
    else roles.push(WRITER);
  }

  // Lead with a coordinator only for genuinely multi-specialist work (3+).
  if (roles.length >= 3) roles.unshift(COORDINATOR);

  // Cap at four so the card stays calm.
  return roles.slice(0, 4);
}

// ── Auth headers (dev-token fallback, like VanceOverlay) ─────────────────────
// On a local single-user build the Supabase session may be absent; the backend
// accepts a "dev-token" bearer in that case. We never block onboarding on auth.

export type GetSessionToken = () => Promise<string | null>;

/**
 * Build JSON auth headers. Uses the real Supabase access token when present,
 * otherwise falls back to the "dev-token" bearer the local backend accepts.
 * Pass a token getter so this stays pure and testable.
 */
export async function buildAuthHeaders(getToken: GetSessionToken): Promise<Record<string, string>> {
  let token = "dev-token";
  try {
    const t = await getToken();
    if (t) token = t;
  } catch {
    /* fall through to dev-token */
  }
  return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
}

// ── Persona memory line ──────────────────────────────────────────────────────
// The "tell me about your work" text is saved two honest ways by the component:
// staged to memory (POST /api/v3/memory/stage) and, when a name/vibe is chosen,
// woven into PERSONA.md via the identity block. This helper formats the plain
// fact line for memory so the kind/label stay consistent.

export function workContextToMemory(text: string): { content: string; kind: string } | null {
  const t = normalizeWorkflow(text);
  if (!t) return null;
  return { content: `About my work: ${t}`, kind: "fact" };
}

// ── Identity summary (for the final recap) ───────────────────────────────────

export function describeVibe(personalityId: string): Vibe | null {
  return ONBOARDING_VIBES.find((v) => v.personalityId === personalityId) ?? null;
}

/**
 * Compose the short identity sentence shown on the recap card. Honest and
 * specific: names the assistant and its vibe without overclaiming.
 */
export function identitySummary(name: string, personality: Personality, tone: Tone): string {
  const display = name.trim() || "Vance";
  const toneWord =
    tone === "concise" ? "brief" : tone === "detailed" ? "thorough" : "clear";
  return `${display} is set up with a ${personality.tagline.toLowerCase().replace(/\.$/, "")} voice, ${toneWord} replies.`;
}
