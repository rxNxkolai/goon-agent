import { describe, it, expect } from "vitest";
import { ITEMS, getItem, resolveBooConfig } from "./wardrobe";
import { BOO_THEMES } from "../../components/themes/boo/booThemes";

describe("wardrobe catalog", () => {
  it("has at least 3 items per slot", () => {
    for (const slot of ["worn", "held", "ground", "fx"] as const) {
      const count = ITEMS.filter((i) => i.slot === slot).length;
      expect(count).toBeGreaterThanOrEqual(3);
    }
  });

  it("getItem returns the catalog item by id and undefined for unknowns", () => {
    const first = ITEMS[0];
    expect(getItem(first.id)).toBe(first);
    expect(getItem("does-not-exist")).toBeUndefined();
  });

  it("every item carries a slot, name, source, and themeOrigin", () => {
    for (const item of ITEMS) {
      expect(item.id.length).toBeGreaterThan(0);
      expect(item.name.length).toBeGreaterThan(0);
      expect(["worn", "held", "ground", "fx"]).toContain(item.slot);
      expect(["free", "plan", "milestone", "egg", "seasonal"]).toContain(item.source);
      expect(item.themeOrigin in BOO_THEMES).toBe(true);
    }
  });
});

describe("resolveBooConfig", () => {
  it("falls back to the base theme config when the loadout is empty", () => {
    const base = BOO_THEMES.vance;
    const resolved = resolveBooConfig("vance", undefined);
    expect(resolved.worn).toBe(base.worn);
    expect(resolved.held).toBe(base.held);
    expect(resolved.ground).toBe(base.ground);
    expect(resolved.pose).toBe(base.pose);
    expect(resolved.gagFx).toBe(base.gagFx);
  });

  it("falls back per-slot for slots not set in the loadout", () => {
    const base = BOO_THEMES.library;
    const resolved = resolveBooConfig("library", {});
    expect(resolved.worn).toBe(base.worn);
    expect(resolved.held).toBe(base.held);
    expect(resolved.ground).toBe(base.ground);
  });

  it("applies a worn override from another theme's item", () => {
    const nightcap = ITEMS.find((i) => i.slot === "worn" && i.themeOrigin === "night");
    expect(nightcap).toBeDefined();
    const base = BOO_THEMES.vance;
    const resolved = resolveBooConfig("vance", { worn: nightcap!.id });
    // worn is overridden with night's worn fragment; other slots untouched.
    expect(resolved.worn).toBe(BOO_THEMES.night.worn);
    expect(resolved.worn).not.toBe(base.worn);
    expect(resolved.held).toBe(base.held);
    expect(resolved.ground).toBe(base.ground);
  });

  it("applies a held override from another theme's item", () => {
    const magnifier = ITEMS.find((i) => i.slot === "held" && i.themeOrigin === "vance");
    expect(magnifier).toBeDefined();
    const resolved = resolveBooConfig("night", { held: magnifier!.id });
    expect(resolved.held).toBe(BOO_THEMES.vance.held);
    expect(resolved.worn).toBe(BOO_THEMES.night.worn);
  });

  it("applies a ground override from another theme's item", () => {
    const rug = ITEMS.find((i) => i.slot === "ground" && i.themeOrigin === "library");
    expect(rug).toBeDefined();
    const resolved = resolveBooConfig("vance", { ground: rug!.id });
    expect(resolved.ground).toBe(BOO_THEMES.library.ground);
    expect(resolved.held).toBe(BOO_THEMES.vance.held);
  });

  it("applies an fx override onto the gagFx slot", () => {
    const fxItem = ITEMS.find((i) => i.slot === "fx" && i.themeOrigin === "studio");
    expect(fxItem).toBeDefined();
    const resolved = resolveBooConfig("vance", { fx: fxItem!.id });
    expect(resolved.gagFx).toBe(BOO_THEMES.studio.gagFx);
  });

  it("ignores unknown item ids and keeps the base slot", () => {
    const base = BOO_THEMES.vance;
    const resolved = resolveBooConfig("vance", { worn: "totally-made-up" });
    expect(resolved.worn).toBe(base.worn);
  });
});
