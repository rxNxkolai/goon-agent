import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  knownCollectibleIds,
  isKnownCollectible,
  dropUnknownIds,
  LocalOwnershipStore,
} from "./ownership";

// Minimal localStorage mock for node env (mirrors store.test.ts).
function installLocalStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  const ls = {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => void data.clear(),
  };
  vi.stubGlobal("localStorage", ls);
  return data;
}

describe("ownership ids", () => {
  it("knownCollectibleIds includes every wardrobe item and every personality", () => {
    const ids = knownCollectibleIds();
    expect(ids.has("vance")).toBe(true); // personality
    expect(ids.has("worn-nightcap")).toBe(true); // wardrobe item
    expect(ids.has("not-a-thing")).toBe(false);
  });

  it("isKnownCollectible recognizes catalog ids and rejects junk", () => {
    expect(isKnownCollectible("curator")).toBe(true);
    expect(isKnownCollectible("held-book")).toBe(true);
    expect(isKnownCollectible("made-up")).toBe(false);
  });

  it("dropUnknownIds keeps known ids, removes unknowns, and de-duplicates", () => {
    const out = dropUnknownIds(["curator", "made-up", "held-book", "curator"]);
    expect(out).toContain("curator");
    expect(out).toContain("held-book");
    expect(out).not.toContain("made-up");
    expect(out.filter((x) => x === "curator").length).toBe(1);
  });
});

describe("LocalOwnershipStore", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("starts empty when nothing is stored", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    expect(store.getOwned()).toEqual([]);
    expect(store.getDiscovered()).toEqual([]);
  });

  it("marks owned and persists across reloads, de-duplicating", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    const changed = store.markOwned(["curator", "curator"]);
    expect(changed).toContain("curator");
    expect(store.isOwned("curator")).toBe(true);
    const reloaded = new LocalOwnershipStore();
    expect(reloaded.getOwned()).toEqual(["curator"]);
  });

  it("markOwned returns only the newly added ids", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    store.markOwned(["curator"]);
    const added = store.markOwned(["curator", "held-book"]);
    expect(added).toEqual(["held-book"]);
  });

  it("ignores unknown ids when marking owned/discovered", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    store.markOwned(["made-up", "curator"]);
    expect(store.getOwned()).toEqual(["curator"]);
    store.markDiscovered(["also-fake", "fx-twinkle"]);
    expect(store.getDiscovered()).toContain("fx-twinkle");
    expect(store.getDiscovered()).not.toContain("also-fake");
  });

  it("owning a collectible also marks it discovered", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    store.markOwned(["curator"]);
    expect(store.isDiscovered("curator")).toBe(true);
  });

  it("marks discovered and reports discovery state", () => {
    installLocalStorage();
    const store = new LocalOwnershipStore();
    store.markDiscovered(["fx-twinkle"]);
    expect(store.isDiscovered("fx-twinkle")).toBe(true);
    expect(store.isDiscovered("fx-bubbles")).toBe(false);
  });
});
