import { describe, it, expect } from "vitest";
import {
  allCollectibles,
  collectibleState,
  milestoneRequirementFor,
  type CollectibleEntry,
} from "./collection";
import { MILESTONES } from "./milestones";

const ctx = (over: Partial<Parameters<typeof collectibleState>[1]> = {}) => ({
  owned: new Set<string>(),
  discovered: new Set<string>(),
  tier: "free" as const,
  ...over,
});

const find = (id: string): CollectibleEntry => {
  const e = allCollectibles().find((c) => c.id === id);
  if (!e) throw new Error(`missing collectible ${id}`);
  return e;
};

describe("allCollectibles", () => {
  it("includes personalities, wardrobe items, and the egg/seasonal extras", () => {
    const all = allCollectibles();
    expect(all.some((c) => c.kind === "personality")).toBe(true);
    expect(all.some((c) => c.kind === "wardrobe")).toBe(true);
    expect(all.some((c) => c.kind === "extra")).toBe(true);
  });
});

describe("collectibleState", () => {
  it("owned wins over every other state", () => {
    const plan = find("astronomer"); // plan personality
    expect(collectibleState(plan, ctx({ owned: new Set(["astronomer"]) }))).toBe("owned");
  });

  it("free personality with no gate is owned", () => {
    expect(collectibleState(find("vance"), ctx())).toBe("owned");
  });

  it("plan item is plan-locked at free tier and owned once tier qualifies", () => {
    const plan = find("astronomer"); // companion
    expect(collectibleState(plan, ctx({ tier: "free" }))).toBe("plan-locked");
    expect(collectibleState(plan, ctx({ tier: "companion" }))).toBe("owned");
  });

  it("a milestone target is milestone-locked until owned", () => {
    const unlockId = MILESTONES[0].unlocks;
    expect(collectibleState(find(unlockId), ctx())).toBe("milestone-locked");
    expect(collectibleState(find(unlockId), ctx({ owned: new Set([unlockId]) }))).toBe("owned");
  });

  it("an egg is hidden until discovered, then owned", () => {
    const egg = find("egg-konami");
    expect(collectibleState(egg, ctx())).toBe("egg");
    expect(collectibleState(egg, ctx({ discovered: new Set(["egg-konami"]) }))).toBe("owned");
  });

  it("a seasonal item reports the seasonal state and carries its window", () => {
    const seasonal = find("seasonal-snow");
    expect(collectibleState(seasonal, ctx())).toBe("seasonal");
    expect(seasonal.season).toBe("December");
  });
});

describe("milestoneRequirementFor", () => {
  it("returns the requirement text for a milestone-gated id", () => {
    const m = MILESTONES[0];
    expect(milestoneRequirementFor(m.unlocks)).toBe(m.requirement);
  });
  it("returns undefined for a non-gated id", () => {
    expect(milestoneRequirementFor("vance")).toBeUndefined();
  });
});
