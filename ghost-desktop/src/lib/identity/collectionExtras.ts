/**
 * Collection-only extras: egg + seasonal collectibles.
 *
 * These are not part of the equippable wardrobe loadout or the personality list.
 * They exist so the Collection grid can show real hidden-egg (??? until
 * discovered) and seasonal (shows its window) states. This is a dependency-free
 * leaf module so both ownership.ts and collection.ts can read it without a cycle.
 */
import type { ItemSource } from "./types";

export interface CollectionExtra {
  id: string;
  name: string;
  source: Extract<ItemSource, "egg" | "seasonal">;
  // Seasonal availability window text (e.g. "December"); only for seasonal.
  season?: string;
}

export const COLLECTION_EXTRAS: CollectionExtra[] = [
  { id: "egg-konami", name: "Secret Boo", source: "egg" },
  { id: "egg-confetti", name: "Party Trick", source: "egg" },
  { id: "seasonal-snow", name: "First Snow", source: "seasonal", season: "December" },
  { id: "seasonal-bloom", name: "Spring Bloom", source: "seasonal", season: "April" },
];
