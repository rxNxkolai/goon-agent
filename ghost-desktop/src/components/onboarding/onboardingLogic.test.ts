/**
 * Unit tests for the pure onboarding helpers. Node env, no DOM.
 */

import { describe, it, expect } from "vitest";
import {
  ONBOARDING_VIBES,
  normalizeWorkflow,
  proposeTeam,
  buildAuthHeaders,
  workContextToMemory,
  identitySummary,
  describeVibe,
  commitWorkflow,
  MAX_WORKFLOWS,
  type Workflow,
} from "./onboardingLogic";
import { getPersonality } from "../../lib/identity/personalities";

describe("normalizeWorkflow", () => {
  it("trims, collapses whitespace, and rejects empty", () => {
    expect(normalizeWorkflow("  draft   my   emails  ")).toBe("draft my emails");
    expect(normalizeWorkflow("   ")).toBeNull();
    expect(normalizeWorkflow("")).toBeNull();
  });

  it("clamps to 280 chars", () => {
    const long = "a".repeat(400);
    expect(normalizeWorkflow(long)?.length).toBe(280);
  });
});

describe("commitWorkflow", () => {
  // This is the logic the Next handler reuses so a typed-but-not-added workflow
  // is captured instead of silently discarded (the step-3 bug).
  it("captures a typed line, normalizing it, and reports added", () => {
    const { next, added } = commitWorkflow([], "  triage   my inbox  ");
    expect(added).toBe(true);
    expect(next).toHaveLength(1);
    expect(next[0]!.text).toBe("triage my inbox");
    expect(next[0]!.id).toBeTruthy();
  });

  it("no-ops on empty or whitespace-only text", () => {
    const list: Workflow[] = [];
    expect(commitWorkflow(list, "   ")).toEqual({ next: list, added: false });
    expect(commitWorkflow(list, "")).toEqual({ next: list, added: false });
    // same reference back, so the caller will not clear its draft
    expect(commitWorkflow(list, "   ").next).toBe(list);
  });

  it("does not duplicate a workflow already captured (case-insensitive)", () => {
    const list: Workflow[] = [{ id: "a", text: "Triage my inbox" }];
    const { next, added } = commitWorkflow(list, "  triage my INBOX ");
    expect(added).toBe(false);
    expect(next).toBe(list);
    expect(next).toHaveLength(1);
  });

  it("refuses to add past MAX_WORKFLOWS", () => {
    const full: Workflow[] = Array.from({ length: MAX_WORKFLOWS }, (_, i) => ({
      id: String(i),
      text: `workflow ${i}`,
    }));
    const { next, added } = commitWorkflow(full, "one more");
    expect(added).toBe(false);
    expect(next).toBe(full);
    expect(next).toHaveLength(MAX_WORKFLOWS);
  });

  it("appends without mutating the original list", () => {
    const list: Workflow[] = [{ id: "a", text: "first" }];
    const { next } = commitWorkflow(list, "second");
    expect(next).not.toBe(list);
    expect(list).toHaveLength(1);
    expect(next.map((w) => w.text)).toEqual(["first", "second"]);
  });
});

describe("proposeTeam", () => {
  it("always returns 2 to 4 roles", () => {
    for (const text of ["", "do a thing", "organize my downloads and write a summary and research the market and analyze the data"]) {
      const team = proposeTeam(text);
      expect(team.length).toBeGreaterThanOrEqual(2);
      expect(team.length).toBeLessThanOrEqual(4);
    }
  });

  it("is deterministic", () => {
    const a = proposeTeam("research competitors and draft a report");
    const b = proposeTeam("research competitors and draft a report");
    expect(a).toEqual(b);
  });

  it("includes an operator for file/desktop work", () => {
    const team = proposeTeam("clean up my downloads folder and rename files");
    expect(team.some((r) => r.role === "operator")).toBe(true);
  });

  it("includes a writer for drafting work", () => {
    const team = proposeTeam("draft a reply to my client");
    expect(team.some((r) => r.role === "writer")).toBe(true);
  });

  it("includes a researcher for research work", () => {
    const team = proposeTeam("find the best flights to Tokyo");
    expect(team.some((r) => r.role === "researcher")).toBe(true);
  });

  it("leads with a coordinator only for multi-specialist work", () => {
    const big = proposeTeam("research the market, analyze the spreadsheet, and write a report");
    expect(big[0].role).toBe("coordinator");
    const small = proposeTeam("draft an email");
    expect(small[0].role).not.toBe("coordinator");
  });

  it("never leaves a lone specialist", () => {
    const team = proposeTeam("open my apps");
    expect(team.length).toBeGreaterThanOrEqual(2);
  });
});

describe("buildAuthHeaders", () => {
  it("uses the real token when present", async () => {
    const h = await buildAuthHeaders(async () => "real-token-123");
    expect(h.Authorization).toBe("Bearer real-token-123");
    expect(h["Content-Type"]).toBe("application/json");
  });

  it("falls back to dev-token when no session", async () => {
    const h = await buildAuthHeaders(async () => null);
    expect(h.Authorization).toBe("Bearer dev-token");
  });

  it("falls back to dev-token when the getter throws", async () => {
    const h = await buildAuthHeaders(async () => {
      throw new Error("no supabase");
    });
    expect(h.Authorization).toBe("Bearer dev-token");
  });
});

describe("workContextToMemory", () => {
  it("formats a fact line, or null when empty", () => {
    expect(workContextToMemory("I run a small design studio")).toEqual({
      content: "About my work: I run a small design studio",
      kind: "fact",
    });
    expect(workContextToMemory("   ")).toBeNull();
  });
});

describe("vibes + identity summary", () => {
  it("offers only free vibes that map to real personalities", () => {
    for (const v of ONBOARDING_VIBES) {
      const p = getPersonality(v.personalityId);
      expect(p.id).toBe(v.personalityId);
      expect(p.tier).toBe("free");
    }
  });

  it("describeVibe resolves a known vibe and returns null otherwise", () => {
    expect(describeVibe("vance")?.personalityId).toBe("vance");
    expect(describeVibe("nonexistent")).toBeNull();
  });

  it("identitySummary names the assistant and never throws", () => {
    const p = getPersonality("vance");
    expect(identitySummary("Nova", p, "concise")).toContain("Nova");
    expect(identitySummary("", p, "balanced")).toContain("Vance");
  });
});
