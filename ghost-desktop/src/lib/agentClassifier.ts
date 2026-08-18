// Agent classifier — local, deterministic-first.
// Maps a free-form user prompt to a suggested AgentRole.
// This is intentionally rule-based so it costs nothing and is testable.
// Backend can override later via /api/v3 if/when wired.

import type { AgentRole } from "../types/agents";

const RULES: Array<{ role: AgentRole; patterns: RegExp[] }> = [
  {
    role: "inbox",
    patterns: [
      /\b(email|inbox|gmail|reply|message|draft|triage|unread|sender|subject|reply\s+to)\b/i,
      /\bsend\s+(an?\s+)?email\b/i,
    ],
  },
  {
    role: "calendar",
    patterns: [
      /\b(calendar|schedule|meeting|appointment|book\s+a\s+time|free\s+time|availability|invite|cal)\b/i,
      /\bblock\s+(focus|time|the\s+morning|the\s+afternoon)\b/i,
      /\bplan\s+my\s+(day|week|tomorrow|monday|tuesday|wednesday|thursday|friday|weekend)\b/i,
    ],
  },
  {
    role: "shopping",
    patterns: [
      /\b(buy|purchase|order|cart|checkout|coupon|deal|cheaper|on\s+sale|sale|deal|amazon|shopping|price)\b/i,
      /\b(compare|find\s+the\s+best|cheapest)\s+\w+/i,
    ],
  },
  {
    role: "research",
    patterns: [
      /\b(research|summari[sz]e|read|sources?|article|paper|report|brief|compare\s+the|what\s+do\s+you\s+know\s+about|tell\s+me\s+about)\b/i,
      /\b(find\s+(out|me)|look\s+into|investigate|explain)\b/i,
    ],
  },
  {
    role: "coding",
    patterns: [
      /\b(code|function|class|bug|stack\s+trace|refactor|tests?|typescript|python|react|component|api|backend|frontend|debug)\b/i,
      /\b(write|build|implement|fix)\s+(a\s+)?\w*\s*(function|component|module|hook|page|script)\b/i,
    ],
  },
  {
    role: "bug_reporter",
    patterns: [
      /\b(file\s+a\s+bug|report\s+a\s+bug|something\s+is\s+broken|this\s+failed|why\s+did\s+this\s+fail|repro|crash|not\s+working|broken)\b/i,
    ],
  },
  {
    role: "support",
    patterns: [
      /\b(how\s+do\s+i|how\s+can\s+i|what\s+can\s+ghost|help\s+me\s+understand|walkthrough|tutorial|onboard|setup\s+help)\b/i,
    ],
  },
  // Operator beats Browser when the verb is desktop-y (open/launch/play app).
  {
    role: "operator",
    patterns: [
      /^(?:can\s+you\s+)?(open|launch|start|play|run)\s+/i,
      /\b(spotify|epic|notion|excel|word|outlook|slack|discord|teams|chrome|edge|firefox|vs\s*code|figma)\b/i,
    ],
  },
  {
    role: "browser",
    patterns: [
      /\b(go\s+to|navigate|browse|visit|click|fill|submit|on\s+the\s+page|tab|website)\b/i,
      /\bhttps?:\/\//i,
      /\b\w+\.(com|org|net|io|co|dev|ai|app|me)\b/i,
    ],
  },
];

export type AgentSuggestion = {
  role: AgentRole;
  confidence: number; // 0..1
  reason: string;
};

export function classifyAgent(prompt: string): AgentSuggestion | null {
  const text = (prompt ?? "").trim();
  if (!text) return null;

  let best: AgentSuggestion | null = null;
  for (const rule of RULES) {
    let hits = 0;
    let matched: string | null = null;
    for (const re of rule.patterns) {
      const m = text.match(re);
      if (m) { hits += 1; if (!matched) matched = m[0]; }
    }
    if (hits > 0) {
      const confidence = Math.min(0.4 + hits * 0.25, 0.95);
      const candidate: AgentSuggestion = {
        role: rule.role,
        confidence,
        reason: matched ? `matched "${matched}"` : "pattern match",
      };
      if (!best || candidate.confidence > best.confidence) {
        best = candidate;
      }
    }
  }
  return best;
}
