import { describe, it, expect } from "vitest";
import {
  MILESTONES,
  isMilestoneMet,
  evaluateMilestones,
  type CollectionStats,
} from "./milestones";
import { isKnownCollectible } from "./ownership";

const ZERO: CollectionStats = {
  tasksCompleted: 0,
  firstDelegated: false,
  firstScheduled: false,
  themesVisited: 0,
  approvalsGranted: 0,
};

describe("milestones catalog", () => {
  it("defines at least six milestones, each unlocking a known collectible", () => {
    expect(MILESTONES.length).toBeGreaterThanOrEqual(6);
    for (const m of MILESTONES) {
      expect(m.id.length).toBeGreaterThan(0);
      expect(m.label.length).toBeGreaterThan(0);
      expect(m.requirement.length).toBeGreaterThan(0);
      expect(m.unlocks.length).toBeGreaterThan(0);
      expect(isKnownCollectible(m.unlocks)).toBe(true);
    }
  });

  it("has unique milestone ids", () => {
    const ids = MILESTONES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("isMilestoneMet threshold logic", () => {
  it("is not met at zero stats", () => {
    for (const m of MILESTONES) {
      expect(isMilestoneMet(m, ZERO)).toBe(false);
    }
  });

  it("is met once the requirement is reached", () => {
    const all: CollectionStats = {
      tasksCompleted: 1000,
      firstDelegated: true,
      firstScheduled: true,
      themesVisited: 100,
      approvalsGranted: 1000,
    };
    for (const m of MILESTONES) {
      expect(isMilestoneMet(m, all)).toBe(true);
    }
  });

  it("respects a count threshold exactly at the boundary", () => {
    const firstTask = MILESTONES.find((m) => m.id === "first-task");
    expect(firstTask).toBeDefined();
    expect(isMilestoneMet(firstTask!, { ...ZERO, tasksCompleted: 0 })).toBe(false);
    expect(isMilestoneMet(firstTask!, { ...ZERO, tasksCompleted: 1 })).toBe(true);
  });

  it("respects a boolean flag milestone", () => {
    const delegated = MILESTONES.find((m) => m.id === "first-delegation");
    expect(delegated).toBeDefined();
    expect(isMilestoneMet(delegated!, { ...ZERO, firstDelegated: false })).toBe(false);
    expect(isMilestoneMet(delegated!, { ...ZERO, firstDelegated: true })).toBe(true);
  });
});

describe("evaluateMilestones", () => {
  it("returns nothing newly unlocked at zero stats", () => {
    expect(evaluateMilestones(ZERO, [])).toEqual([]);
  });

  it("returns only the unlock ids for milestones newly met", () => {
    const stats: CollectionStats = { ...ZERO, tasksCompleted: 1, firstDelegated: true };
    const newly = evaluateMilestones(stats, []);
    const firstTask = MILESTONES.find((m) => m.id === "first-task")!;
    const delegation = MILESTONES.find((m) => m.id === "first-delegation")!;
    expect(newly).toContain(firstTask.unlocks);
    expect(newly).toContain(delegation.unlocks);
  });

  it("does not re-report milestones whose unlock is already owned", () => {
    const stats: CollectionStats = { ...ZERO, tasksCompleted: 1 };
    const firstTask = MILESTONES.find((m) => m.id === "first-task")!;
    const newly = evaluateMilestones(stats, [firstTask.unlocks]);
    expect(newly).not.toContain(firstTask.unlocks);
  });
});
