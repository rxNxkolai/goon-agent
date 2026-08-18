import type { Personality, Tone } from "./types";

export const IDENTITY_START = "<!-- vance:identity:start -->";
export const IDENTITY_END = "<!-- vance:identity:end -->";
const MAX_CHARS = 4000; // matches vance-core ProfileStore._MAX_CHARS

const TONE_LINE: Record<Tone, string> = {
  concise: "Keep replies brief and skimmable. Prefer one tight paragraph over many.",
  balanced: "Keep replies clear and complete without padding.",
  detailed: "Explain your reasoning and steps when it helps the user follow along.",
};

export function composeIdentityBlock(name: string, personality: Personality, tone: Tone): string {
  const displayName = name.trim() || "Vance";
  return [
    IDENTITY_START,
    `Your name is ${displayName}. You are acting as the persona "${personality.name}".`,
    personality.voice,
    TONE_LINE[tone],
    IDENTITY_END,
  ].join("\n");
}

// Replace any existing identity block (between the markers) or append a new one,
// preserving all user-authored content outside the markers. Hard-capped.
export function mergeIdentityIntoPersona(
  existing: string,
  name: string,
  personality: Personality,
  tone: Tone
): string {
  const block = composeIdentityBlock(name, personality, tone);
  const startIdx = existing.indexOf(IDENTITY_START);
  const endIdx = existing.indexOf(IDENTITY_END);

  let merged: string;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existing.slice(0, startIdx).trimEnd();
    const after = existing.slice(endIdx + IDENTITY_END.length).trimStart();
    merged = [before, block, after].filter(Boolean).join("\n\n");
  } else {
    merged = [existing.trimEnd(), block].filter(Boolean).join("\n\n");
  }

  if (merged.length > MAX_CHARS) {
    // Never truncate the identity block itself; trim user content before it.
    const blockStart = merged.indexOf(IDENTITY_START);
    const overflow = merged.length - MAX_CHARS;
    merged = merged.slice(0, Math.max(0, blockStart - overflow)).trimEnd() + "\n\n" + merged.slice(blockStart);
    if (merged.length > MAX_CHARS) merged = merged.slice(merged.length - MAX_CHARS);
  }
  return merged;
}
