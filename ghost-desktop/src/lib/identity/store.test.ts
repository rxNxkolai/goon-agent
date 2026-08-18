import { describe, it, expect, beforeEach, vi } from "vitest";
import { LocalIdentityStore } from "./store";

// Minimal localStorage mock for node env.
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

describe("LocalIdentityStore", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns defaults when nothing is stored", () => {
    installLocalStorage();
    const store = new LocalIdentityStore();
    const id = store.get();
    expect(id.name).toBe("");
    expect(id.personalityId).toBe("vance");
    expect(id.tone).toBe("balanced");
    expect(id.themeId).toBe("vance");
  });

  it("migrates legacy assistantName, tone, and theme on first load", () => {
    installLocalStorage({
      "ghost:settings": JSON.stringify({ assistantName: "Atlas", tone: "concise" }),
      "vance:active-theme-id": "night",
    });
    const store = new LocalIdentityStore();
    const id = store.get();
    expect(id.name).toBe("Atlas");
    expect(id.tone).toBe("concise");
    expect(id.themeId).toBe("night");
  });

  it("persists updates and reloads them", () => {
    const data = installLocalStorage();
    const store = new LocalIdentityStore();
    store.set({ name: "Nova", personalityId: "curator" });
    expect(data.has("vance:identity")).toBe(true);
    const reloaded = new LocalIdentityStore();
    expect(reloaded.get().name).toBe("Nova");
    expect(reloaded.get().personalityId).toBe("curator");
  });

  it("notifies subscribers on change", () => {
    installLocalStorage();
    const store = new LocalIdentityStore();
    const seen: string[] = [];
    const unsub = store.subscribe((id) => seen.push(id.personalityId));
    store.set({ personalityId: "night-owl" });
    expect(seen).toContain("night-owl");
    unsub();
    store.set({ personalityId: "curator" });
    expect(seen).not.toContain("curator");
  });

  it("ignores a corrupt stored blob and falls back to defaults", () => {
    installLocalStorage({ "vance:identity": "{not json" });
    const store = new LocalIdentityStore();
    expect(store.get().personalityId).toBe("vance");
  });
});
