import { describe, it, expect } from "vitest";
import { exportCard, importCard } from "./vanceCard";
import type { Identity } from "./types";

const SAMPLE: Identity = {
  schemaVersion: 1,
  name: "Nova",
  personalityId: "curator",
  tone: "concise",
  themeId: "night",
  wardrobe: { worn: "worn-nightcap", held: "held-book" },
};

describe("vanceCard", () => {
  it("round-trips: export then import equals the input", () => {
    const owned = ["worn-nightcap", "held-book", "curator"];
    const discovered = ["fx-twinkle", "worn-nightcap"];
    const json = exportCard(SAMPLE, owned, discovered);
    const parsed = importCard(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.identity).toEqual(SAMPLE);
    expect(parsed.value.owned).toEqual(owned);
    expect(parsed.value.discovered).toEqual(discovered);
  });

  it("writes schemaVersion 1 in the exported card", () => {
    const json = exportCard(SAMPLE, [], []);
    const obj = JSON.parse(json) as { schemaVersion: number };
    expect(obj.schemaVersion).toBe(1);
  });

  it("drops unknown item ids gracefully and still returns ok", () => {
    const owned = ["worn-nightcap", "totally-made-up", "curator"];
    const discovered = ["fx-twinkle", "no-such-egg"];
    const json = exportCard(SAMPLE, owned, discovered);
    const parsed = importCard(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // Unknown ids are dropped; known wardrobe items and personalities survive.
    expect(parsed.value.owned).toContain("worn-nightcap");
    expect(parsed.value.owned).toContain("curator");
    expect(parsed.value.owned).not.toContain("totally-made-up");
    expect(parsed.value.discovered).toContain("fx-twinkle");
    expect(parsed.value.discovered).not.toContain("no-such-egg");
  });

  it("returns ok:false for bad JSON", () => {
    const parsed = importCard("{not valid json");
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error.length).toBeGreaterThan(0);
  });

  it("returns ok:false when schemaVersion is missing or wrong", () => {
    const wrong = JSON.stringify({ schemaVersion: 99, identity: SAMPLE, owned: [], discovered: [] });
    const parsed = importCard(wrong);
    expect(parsed.ok).toBe(false);
  });

  it("returns ok:false when the payload is not an object", () => {
    expect(importCard("42").ok).toBe(false);
    expect(importCard("null").ok).toBe(false);
    expect(importCard("[]").ok).toBe(false);
  });

  it("tolerates a missing identity by falling back to defaults but still parsing lists", () => {
    const partial = JSON.stringify({ schemaVersion: 1, owned: ["curator"], discovered: [] });
    const parsed = importCard(partial);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.owned).toEqual(["curator"]);
  });
});
