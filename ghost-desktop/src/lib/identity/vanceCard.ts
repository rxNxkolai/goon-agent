/**
 * Vance Card — a portable snapshot of the user's setup: their identity (name,
 * personality, tone, theme, wardrobe loadout) plus the collectibles they own and
 * have discovered. exportCard serializes it to JSON; importCard validates and
 * reconstructs it, tolerating unknown item ids (they are dropped) and refusing
 * malformed or wrong-version payloads.
 */
import type { Identity, Tone, WardrobeLoadout } from "./types";
import type { ThemeId } from "../themes/presets";
import { dropUnknownIds, isKnownCollectible } from "./ownership";
import { getItem } from "./wardrobe";

export const CARD_SCHEMA_VERSION = 1;

export interface VanceCard {
  schemaVersion: typeof CARD_SCHEMA_VERSION;
  identity: Identity;
  owned: string[];
  discovered: string[];
}

export type ImportResult =
  | { ok: true; value: VanceCard }
  | { ok: false; error: string };

const DEFAULT_IDENTITY: Identity = {
  schemaVersion: 1,
  name: "",
  personalityId: "vance",
  tone: "balanced",
  themeId: "vance",
};

/** Serialize an identity plus its owned/discovered ledgers to a Vance Card JSON string. */
export function exportCard(identity: Identity, owned: string[], discovered: string[]): string {
  const card: VanceCard = {
    schemaVersion: CARD_SCHEMA_VERSION,
    identity,
    owned: [...owned],
    discovered: [...discovered],
  };
  return JSON.stringify(card, null, 2);
}

const TONES: Tone[] = ["concise", "balanced", "detailed"];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

// Reconstruct an Identity from untrusted input, falling back to defaults for any
// missing or wrong-typed field and dropping unknown wardrobe item ids.
function coerceIdentity(raw: unknown): Identity {
  if (!isObject(raw)) return { ...DEFAULT_IDENTITY };
  const name = typeof raw.name === "string" ? raw.name : DEFAULT_IDENTITY.name;
  const personalityId =
    typeof raw.personalityId === "string" && isKnownCollectible(raw.personalityId)
      ? raw.personalityId
      : DEFAULT_IDENTITY.personalityId;
  const tone = TONES.includes(raw.tone as Tone) ? (raw.tone as Tone) : DEFAULT_IDENTITY.tone;
  const themeId = typeof raw.themeId === "string" ? (raw.themeId as ThemeId) : DEFAULT_IDENTITY.themeId;

  const identity: Identity = { schemaVersion: 1, name, personalityId, tone, themeId };

  if (isObject(raw.wardrobe)) {
    const loadout: WardrobeLoadout = {};
    for (const slot of ["worn", "held", "ground", "fx"] as const) {
      const id = raw.wardrobe[slot];
      if (typeof id === "string" && getItem(id)?.slot === slot) loadout[slot] = id;
    }
    if (Object.keys(loadout).length > 0) identity.wardrobe = loadout;
  }

  return identity;
}

/** Parse and validate a Vance Card JSON string. Unknown item ids are dropped. */
export function importCard(json: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "That is not valid Vance Card JSON." };
  }

  if (!isObject(raw)) {
    return { ok: false, error: "A Vance Card must be a JSON object." };
  }

  if (raw.schemaVersion !== CARD_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported Vance Card version. Expected ${CARD_SCHEMA_VERSION}.`,
    };
  }

  const value: VanceCard = {
    schemaVersion: CARD_SCHEMA_VERSION,
    identity: coerceIdentity(raw.identity),
    owned: dropUnknownIds(toStringList(raw.owned)),
    discovered: dropUnknownIds(toStringList(raw.discovered)),
  };

  return { ok: true, value };
}
