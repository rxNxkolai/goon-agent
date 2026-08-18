/**
 * Collection catalog — the unified list of everything the Collection grid shows,
 * with each entry's display state derived from ownership, plan tier, milestone
 * requirements, discovery, and seasonal windows.
 *
 * Sources of entries:
 *   - PERSONALITIES (personality collectibles)
 *   - wardrobe ITEMS (cosmetic collectibles)
 *   - SEASONAL_EGGS (collection-only egg + seasonal entries; not equippable yet,
 *     present so those states are real rather than theoretical)
 */
import { PERSONALITIES } from "./personalities";
import { ITEMS } from "./wardrobe";
import { MILESTONES } from "./milestones";
import { getCurrentTier, tierRank } from "./entitlements";
import { COLLECTION_EXTRAS } from "./collectionExtras";
import type { ItemSource, Tier } from "./types";

export type CollectibleKind = "personality" | "wardrobe" | "extra";

export interface CollectibleEntry {
  id: string;
  name: string;
  kind: CollectibleKind;
  source: ItemSource;
  // Tier required for "plan" items; undefined for non-plan sources.
  tier?: Tier;
  // Seasonal availability window text (e.g. "December"); only for seasonal items.
  season?: string;
}

export type CollectibleState =
  | "owned"
  | "plan-locked"
  | "milestone-locked"
  | "egg"
  | "seasonal";

/** All collectibles shown in the Collection grid, in a stable display order. */
export function allCollectibles(): CollectibleEntry[] {
  const personalities: CollectibleEntry[] = PERSONALITIES.map((p) => ({
    id: p.id,
    name: p.name,
    kind: "personality",
    source: p.source,
    tier: p.tier,
  }));
  const wardrobe: CollectibleEntry[] = ITEMS.map((i) => ({
    id: i.id,
    name: i.name,
    kind: "wardrobe",
    source: i.source,
  }));
  const extras: CollectibleEntry[] = COLLECTION_EXTRAS.map((e) => ({
    id: e.id,
    name: e.name,
    kind: "extra",
    source: e.source,
    season: e.season,
  }));
  return [...personalities, ...wardrobe, ...extras];
}

// Which milestone (if any) unlocks a given collectible id.
const MILESTONE_BY_UNLOCK = new Map(MILESTONES.map((m) => [m.unlocks, m]));

/** The requirement text for a collectible that is gated behind a milestone. */
export function milestoneRequirementFor(id: string): string | undefined {
  return MILESTONE_BY_UNLOCK.get(id)?.requirement;
}

/**
 * Pure: derive a collectible's display state. Precedence, highest first:
 *   owned -> seasonal -> egg(undiscovered) -> milestone-locked -> plan-locked.
 * A plan item the current tier already unlocks but has not been "owned" still
 * shows as plan-locked until earned/equipped; free items with no milestone gate
 * resolve to owned implicitly via the owned set the caller maintains.
 */
export function collectibleState(
  entry: CollectibleEntry,
  ctx: { owned: ReadonlySet<string>; discovered: ReadonlySet<string>; tier: Tier }
): CollectibleState {
  if (ctx.owned.has(entry.id)) return "owned";
  if (entry.source === "seasonal") return "seasonal";
  if (entry.source === "egg") return ctx.discovered.has(entry.id) ? "owned" : "egg";
  if (entry.source === "milestone" || MILESTONE_BY_UNLOCK.has(entry.id)) return "milestone-locked";
  if (entry.source === "plan") {
    return entry.tier && tierRank(ctx.tier) >= tierRank(entry.tier) ? "owned" : "plan-locked";
  }
  // Free with no gate: treated as owned.
  return "owned";
}

/** Convenience: read the live tier for state derivation. */
export function currentTier(): Tier {
  return getCurrentTier();
}
