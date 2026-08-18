import type { ThemeId } from "../themes/presets";

// Where a personality or cosmetic comes from. Plan 4 adds milestone/egg/seasonal logic.
export type ItemSource = "free" | "plan" | "milestone" | "egg" | "seasonal";

// Plan tiers. Mirrors the shipped pricing (Free / Companion / Max).
export type Tier = "free" | "companion" | "max";

// Tone modifies the persona voice. Reuses the existing GhostSettings tone values.
export type Tone = "concise" | "balanced" | "detailed";

export interface TimedGreeting {
  // Local hour range [from, to). Wraps past midnight when from > to.
  from: number;
  to: number;
  line: string;
}

export interface Personality {
  id: string;
  name: string;
  tagline: string;
  // ~1 short paragraph of style guidance, composed into PERSONA.md.
  voice: string;
  greetings: TimedGreeting[];
  // Which theme's ambient overlay this character uses (reuses existing overlays).
  overlayTheme: ThemeId;
  // Minimum tier required to equip. "free" is always available.
  tier: Tier;
  source: ItemSource;
}

// A four-slot Boo dress-up loadout. Each value is a wardrobe item id (see
// wardrobe.ts). An omitted slot means "native fit" — use the active theme's own
// fragment for that slot. "fx" maps to the gag/effects layer.
export interface WardrobeLoadout {
  worn?: string;
  held?: string;
  ground?: string;
  fx?: string;
}

// The user's saved identity. Persisted by the IdentityStore.
export interface Identity {
  schemaVersion: 1;
  name: string; // empty string means "use the default name (Vance)"
  personalityId: string;
  tone: Tone;
  themeId: ThemeId;
  // Optional Boo dress-up. Omitted entirely = native fit (theme's own look).
  wardrobe?: WardrobeLoadout;
}
