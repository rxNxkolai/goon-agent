/**
 * Boo Wardrobe — a 4-slot dress-up catalog decomposed from the existing
 * per-theme Boo configs (BOO_THEMES). Each WardrobeItem names a slot and the
 * theme it was lifted from; its actual visual fragment is read live from that
 * theme's config so the dressed Boo renders pixel-identical to the source theme.
 *
 * Slots mirror the BooThemeConfig content layers:
 *   worn   -> BooThemeConfig.worn   (on the body, in front of the face)
 *   held   -> BooThemeConfig.held   (the play prop)
 *   ground -> BooThemeConfig.ground (under the feet)
 *   fx     -> BooThemeConfig.gagFx  (the idle/gag effects layer)
 *
 * resolveBooConfig(baseThemeId, loadout) returns a BooThemeConfig: the base
 * theme's config with any loadout slot replaced by that item's fragment. An
 * omitted (or unknown) slot keeps the base theme's own fragment ("native fit").
 */
import type { ThemeId } from "../themes/presets";
import type { ItemSource } from "./types";
import type { WardrobeLoadout } from "./types";
import { BOO_THEMES, type BooThemeConfig } from "../../components/themes/boo/booThemes";

export type WardrobeSlot = "worn" | "held" | "ground" | "fx";

export interface WardrobeItem {
  id: string;
  slot: WardrobeSlot;
  name: string;
  source: ItemSource;
  // Which theme this slot fragment was decomposed from.
  themeOrigin: ThemeId;
}

/**
 * The catalog. Drawn from the 10 shipped theme configs, at least 3 items per
 * slot. Free items are always available; "plan" items gate behind a tier.
 */
export const ITEMS: WardrobeItem[] = [
  // ---- worn (8) ----
  { id: "worn-nightcap", slot: "worn", name: "Nightcap", source: "free", themeOrigin: "night" },
  { id: "worn-straw-hat", slot: "worn", name: "Straw Sun Hat", source: "free", themeOrigin: "garden" },
  { id: "worn-beret", slot: "worn", name: "Artist Beret", source: "free", themeOrigin: "studio" },
  { id: "worn-flower-crown", slot: "worn", name: "Flower Crown", source: "free", themeOrigin: "flower" },
  { id: "worn-reading-glasses", slot: "worn", name: "Reading Glasses", source: "free", themeOrigin: "library" },
  { id: "worn-snorkel-mask", slot: "worn", name: "Snorkel Mask", source: "free", themeOrigin: "ocean" },
  { id: "worn-space-goggles", slot: "worn", name: "Space Goggles", source: "plan", themeOrigin: "cosmic" },
  { id: "worn-beach-set", slot: "worn", name: "Trunks & Shades", source: "plan", themeOrigin: "warm" },

  // ---- held (8) ----
  { id: "held-magnifier", slot: "held", name: "Magnifier", source: "free", themeOrigin: "vance" },
  { id: "held-star", slot: "held", name: "Reaching Star", source: "free", themeOrigin: "night" },
  { id: "held-book", slot: "held", name: "Open Book", source: "free", themeOrigin: "library" },
  { id: "held-sketchpad", slot: "held", name: "Sketchpad & Pencil", source: "free", themeOrigin: "studio" },
  { id: "held-watering-can", slot: "held", name: "Watering Can", source: "free", themeOrigin: "garden" },
  { id: "held-bloom", slot: "held", name: "Single Bloom", source: "free", themeOrigin: "flower" },
  { id: "held-beach-ball", slot: "held", name: "Beach Ball", source: "plan", themeOrigin: "warm" },
  { id: "held-telescope", slot: "held", name: "Telescope", source: "plan", themeOrigin: "cosmic" },

  // ---- ground (8) ----
  { id: "ground-shadow", slot: "ground", name: "Soft Shadow", source: "free", themeOrigin: "vance" },
  { id: "ground-rug", slot: "ground", name: "Reading Rug", source: "free", themeOrigin: "library" },
  { id: "ground-splatter-mat", slot: "ground", name: "Splatter Mat", source: "free", themeOrigin: "studio" },
  { id: "ground-grass", slot: "ground", name: "Garden Patch", source: "free", themeOrigin: "garden" },
  { id: "ground-flower-patch", slot: "ground", name: "Flower Patch", source: "free", themeOrigin: "flower" },
  { id: "ground-sand", slot: "ground", name: "Beach Sand", source: "free", themeOrigin: "warm" },
  { id: "ground-seabed", slot: "ground", name: "Seabed", source: "plan", themeOrigin: "ocean" },
  { id: "ground-moon-rock", slot: "ground", name: "Moon Rock", source: "plan", themeOrigin: "cosmic" },

  // ---- fx (8) ----
  { id: "fx-snoop", slot: "fx", name: "Curious Question", source: "free", themeOrigin: "vance" },
  { id: "fx-zzz", slot: "fx", name: "Sleepy Z's", source: "free", themeOrigin: "library" },
  { id: "fx-idea-spark", slot: "fx", name: "Idea Spark", source: "free", themeOrigin: "studio" },
  { id: "fx-watering", slot: "fx", name: "Watering Drops", source: "free", themeOrigin: "garden" },
  { id: "fx-tanning-zzz", slot: "fx", name: "Tanning Z's", source: "free", themeOrigin: "warm" },
  { id: "fx-twinkle", slot: "fx", name: "Quiet Twinkle", source: "free", themeOrigin: "dark" },
  { id: "fx-stargazing", slot: "fx", name: "Stargazing", source: "plan", themeOrigin: "cosmic" },
  { id: "fx-bubbles", slot: "fx", name: "Curious Bubbles", source: "plan", themeOrigin: "ocean" },
];

const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

/** Look up a catalog item by id. */
export function getItem(id: string): WardrobeItem | undefined {
  return BY_ID.get(id);
}

// The visual a wardrobe item contributes is one of the BooThemeConfig content
// fields. "fx" maps to the gagFx field; the other three map name-for-name.
type SlotFragment =
  | BooThemeConfig["worn"]
  | BooThemeConfig["held"]
  | BooThemeConfig["ground"]
  | BooThemeConfig["gagFx"];

/** Read the live slot fragment an item contributes, from its origin theme. */
function fragmentFor(item: WardrobeItem): SlotFragment {
  const origin = BOO_THEMES[item.themeOrigin];
  switch (item.slot) {
    case "worn":
      return origin.worn;
    case "held":
      return origin.held;
    case "ground":
      return origin.ground;
    case "fx":
      return origin.gagFx;
  }
}

/**
 * Compose a BooThemeConfig from the base theme plus a loadout. For each slot the
 * loadout names a known item, swap in that item's fragment; otherwise keep the
 * base theme's own fragment. Returns a fresh config (the base is never mutated).
 */
export function resolveBooConfig(
  baseThemeId: ThemeId,
  loadout: WardrobeLoadout | undefined
): BooThemeConfig {
  const base = BOO_THEMES[baseThemeId];
  if (!loadout) return base;

  const next: BooThemeConfig = { ...base };

  const worn = loadout.worn ? getItem(loadout.worn) : undefined;
  if (worn && worn.slot === "worn") next.worn = fragmentFor(worn) as BooThemeConfig["worn"];

  const held = loadout.held ? getItem(loadout.held) : undefined;
  if (held && held.slot === "held") next.held = fragmentFor(held) as BooThemeConfig["held"];

  const ground = loadout.ground ? getItem(loadout.ground) : undefined;
  if (ground && ground.slot === "ground") next.ground = fragmentFor(ground) as BooThemeConfig["ground"];

  const fx = loadout.fx ? getItem(loadout.fx) : undefined;
  if (fx && fx.slot === "fx") next.gagFx = fragmentFor(fx) as BooThemeConfig["gagFx"];

  return next;
}
