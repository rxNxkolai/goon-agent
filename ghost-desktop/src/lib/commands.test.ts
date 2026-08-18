import { describe, expect, it } from "vitest";
import { COMMANDS, filterCommands } from "./commands";

describe("COMMANDS registry (brief Phase 4)", () => {
  it("carries the Phase 4 palette items and no sandbox toggle", () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(ids).toContain("act-open-receipts");
    expect(ids).toContain("act-pause-all");
    expect(ids).toContain("act-resume-all");
    // The live flags are boot-time env config with no backend setter, so a
    // sandbox toggle would be fake and must not exist.
    expect(ids.some((id) => id.includes("sandbox"))).toBe(false);
  });

  it("open receipts navigates to the tasks view", () => {
    const cmd = COMMANDS.find((c) => c.id === "act-open-receipts");
    const seen: string[] = [];
    cmd?.run((v) => seen.push(v));
    expect(seen).toEqual(["tasks"]);
  });

  it("pause and resume survive a windowless run and match kill-switch search", () => {
    const pause = COMMANDS.find((c) => c.id === "act-pause-all");
    expect(pause).toBeDefined();
    expect(() => pause?.run(() => undefined)).not.toThrow();
    const hits = filterCommands(COMMANDS, "kill switch").map((c) => c.id);
    expect(hits).toEqual(expect.arrayContaining(["act-pause-all", "act-resume-all"]));
  });
});
