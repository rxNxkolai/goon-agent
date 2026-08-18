import type { Personality, Tier } from "./types";

const RANK: Record<Tier, number> = { free: 0, companion: 1, max: 2 };
const BOO_GRANT: Record<Tier, "default" | "standard" | "premium"> = {
  free: "default",
  companion: "standard",
  max: "premium",
};

export function tierRank(t: Tier): number {
  return RANK[t];
}

export function booGrantForTier(t: Tier): "default" | "standard" | "premium" {
  return BOO_GRANT[t];
}

export function isPersonalityUnlocked(p: Personality, tier: Tier): boolean {
  return RANK[tier] >= RANK[p.tier];
}

// Stub EntitlementsProvider. The pricing project replaces the body of this
// function (e.g. read the user's plan from the backend) with no other changes.
// Optional dev override: localStorage "vance:tier" = free | companion | max.
export function getCurrentTier(): Tier {
  try {
    const override = localStorage.getItem("vance:tier");
    if (override === "free" || override === "companion" || override === "max") return override;
  } catch {
    /* localStorage unavailable in tests / SSR */
  }
  return "free";
}
