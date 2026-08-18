import { describe, it, expect } from "vitest";
import { composeIdentityBlock, IDENTITY_START, IDENTITY_END, mergeIdentityIntoPersona } from "./persona";
import { getPersonality } from "./personalities";

describe("composeIdentityBlock", () => {
  it("includes name, personality voice, and tone, wrapped in markers", () => {
    const block = composeIdentityBlock("Atlas", getPersonality("night-owl"), "concise");
    expect(block.startsWith(IDENTITY_START)).toBe(true);
    expect(block.trimEnd().endsWith(IDENTITY_END)).toBe(true);
    expect(block).toContain("Atlas");
    expect(block).toContain("night"); // night-owl voice mentions working at night
    expect(block.toLowerCase()).toContain("brief"); // concise tone modifier
  });

  it("falls back to Vance when name is empty", () => {
    const block = composeIdentityBlock("", getPersonality("vance"), "balanced");
    expect(block).toContain("Vance");
  });
});

describe("mergeIdentityIntoPersona", () => {
  it("inserts the block when none exists", () => {
    const out = mergeIdentityIntoPersona("# Vance Persona\n\nSome user notes.", "Atlas", getPersonality("vance"), "balanced");
    expect(out).toContain("Some user notes.");
    expect(out).toContain(IDENTITY_START);
    expect((out.match(new RegExp(IDENTITY_START, "g")) ?? []).length).toBe(1);
  });

  it("replaces an existing block without duplicating, preserving outside content", () => {
    const first = mergeIdentityIntoPersona("# Vance Persona\n\nKeep me.", "Atlas", getPersonality("vance"), "balanced");
    const second = mergeIdentityIntoPersona(first, "Nova", getPersonality("curator"), "detailed");
    expect((second.match(new RegExp(IDENTITY_START, "g")) ?? []).length).toBe(1);
    expect(second).toContain("Keep me.");
    expect(second).toContain("Nova");
    expect(second).not.toContain("Atlas");
  });

  it("stays within the 4000 char cap", () => {
    const out = mergeIdentityIntoPersona("x".repeat(3900), "Atlas", getPersonality("vance"), "balanced");
    expect(out.length).toBeLessThanOrEqual(4000);
  });
});
