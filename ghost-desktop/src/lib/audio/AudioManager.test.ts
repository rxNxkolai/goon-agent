import { describe, it, expect, beforeEach, vi } from "vitest";
import { AudioManager } from "./AudioManager";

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

// Note: AudioContext is intentionally NOT mocked. AudioManager must guard for a
// missing AudioContext (node / SSR) so the persistence logic is exercised in
// isolation. playChime() is a no-op when no AudioContext exists, so we only
// assert on the enabled + volume state that is the load-bearing, testable logic.

describe("AudioManager", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("defaults to enabled with a sane volume when nothing is stored", () => {
    installLocalStorage();
    const am = new AudioManager();
    expect(am.isEnabled()).toBe(true);
    expect(am.getVolume()).toBeGreaterThan(0);
    expect(am.getVolume()).toBeLessThanOrEqual(1);
  });

  it("persists enabled to localStorage and reloads it", () => {
    const data = installLocalStorage();
    const am = new AudioManager();
    am.setEnabled(false);
    expect(data.has("vance:sound")).toBe(true);
    const reloaded = new AudioManager();
    expect(reloaded.isEnabled()).toBe(false);
  });

  it("persists volume to localStorage and reloads it", () => {
    installLocalStorage();
    const am = new AudioManager();
    am.setVolume(0.42);
    const reloaded = new AudioManager();
    expect(reloaded.getVolume()).toBeCloseTo(0.42, 5);
  });

  it("clamps volume into the 0..1 range", () => {
    installLocalStorage();
    const am = new AudioManager();
    am.setVolume(5);
    expect(am.getVolume()).toBe(1);
    am.setVolume(-3);
    expect(am.getVolume()).toBe(0);
  });

  it("does not throw on playChime when no AudioContext is available", () => {
    installLocalStorage();
    const am = new AudioManager();
    expect(() => am.playChime("complete")).not.toThrow();
    expect(() => am.playChime("approval")).not.toThrow();
  });

  it("ignores a corrupt stored blob and falls back to defaults", () => {
    installLocalStorage({ "vance:sound": "{not json" });
    const am = new AudioManager();
    expect(am.isEnabled()).toBe(true);
  });

  it("notifies subscribers when enabled or volume changes", () => {
    installLocalStorage();
    const am = new AudioManager();
    const seen: boolean[] = [];
    const unsub = am.subscribe((s) => seen.push(s.enabled));
    am.setEnabled(false);
    expect(seen).toContain(false);
    unsub();
    am.setEnabled(true);
    // After unsubscribe no further pushes.
    expect(seen.filter((v) => v === true).length).toBe(0);
  });
});
