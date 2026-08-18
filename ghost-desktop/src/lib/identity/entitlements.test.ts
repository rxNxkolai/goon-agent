import { describe, it, expect } from "vitest";
import { booGrantForTier, isPersonalityUnlocked, getCurrentTier, tierRank } from "./entitlements";
import { getPersonality } from "./personalities";

describe("entitlements", () => {
  it("maps tiers to boo grants", () => {
    expect(booGrantForTier("free")).toBe("default");
    expect(booGrantForTier("companion")).toBe("standard");
    expect(booGrantForTier("max")).toBe("premium");
  });

  it("ranks tiers low to high", () => {
    expect(tierRank("free")).toBeLessThan(tierRank("companion"));
    expect(tierRank("companion")).toBeLessThan(tierRank("max"));
  });

  it("unlocks a personality only when the current tier meets its requirement", () => {
    const free = getPersonality("vance"); // tier free
    const companion = getPersonality("astronomer"); // tier companion
    const max = getPersonality("archivist"); // tier max
    expect(isPersonalityUnlocked(free, "free")).toBe(true);
    expect(isPersonalityUnlocked(companion, "free")).toBe(false);
    expect(isPersonalityUnlocked(companion, "companion")).toBe(true);
    expect(isPersonalityUnlocked(max, "companion")).toBe(false);
    expect(isPersonalityUnlocked(max, "max")).toBe(true);
  });

  it("stub provider returns free today", () => {
    expect(getCurrentTier()).toBe("free");
  });
});
