import { describe, it, expect } from "vitest";
import { buildScopePayload, readScope } from "./useAutonomy";

describe("buildScopePayload", () => {
  it("clamps budget to a $0.01 floor and rounds to cents", () => {
    expect(buildScopePayload(base({ max_cost_usd_per_run: 0 })).max_cost_usd_per_run).toBe(0.01);
    expect(buildScopePayload(base({ max_cost_usd_per_run: "0.005" })).max_cost_usd_per_run).toBe(0.01);
    expect(buildScopePayload(base({ max_cost_usd_per_run: "0.309" })).max_cost_usd_per_run).toBe(0.31);
  });

  it("floors runs/day and never goes below 0", () => {
    expect(buildScopePayload(base({ max_runs_per_day: "3.9" })).max_runs_per_day).toBe(3);
    expect(buildScopePayload(base({ max_runs_per_day: -5 })).max_runs_per_day).toBe(0);
  });

  it("drops empty and duplicate allowlist entries, keeping order", () => {
    const s = buildScopePayload(base({ action_allowlist: ["read", " ", "read", "summarize"] }));
    expect(s.action_allowlist).toEqual(["read", "summarize"]);
  });

  it("clamps window hours to 0..23, blank means null, 0 stays 0", () => {
    const s = buildScopePayload(base({ window_start_hour: 0, window_end_hour: "99" }));
    expect(s.window_start_hour).toBe(0);
    expect(s.window_end_hour).toBe(23);
    expect(buildScopePayload(base({ window_start_hour: "" })).window_start_hour).toBeNull();
  });

  it("falls back to safe values for unknown mode/tier/notify", () => {
    const s = buildScopePayload(base({ mode: "bogus", model_tier: "bogus", notify: "bogus" }));
    expect(s.mode).toBe("strict");
    expect(s.model_tier).toBe("eco_local");
    expect(s.notify).toBe("meaningful");
  });
});

describe("readScope", () => {
  it("returns null for a row with no scope", () => {
    expect(readScope({ id: "s1" })).toBeNull();
    expect(readScope(null)).toBeNull();
  });

  it("normalizes a real scope grant", () => {
    const s = readScope({ scope: { mode: "scoped_autonomy", action_allowlist: ["read"],
      max_cost_usd_per_run: 0.3, max_runs_per_day: 1 } });
    expect(s?.mode).toBe("scoped_autonomy");
    expect(s?.action_allowlist).toEqual(["read"]);
  });
});

function base(over: Record<string, unknown> = {}) {
  return {
    mode: "scoped_autonomy",
    action_allowlist: ["summarize"],
    max_cost_usd_per_run: 0.25,
    max_runs_per_day: 1,
    window_start_hour: null,
    window_end_hour: null,
    model_tier: "eco_local",
    notify: "meaningful",
    ...over,
  } as Parameters<typeof buildScopePayload>[0];
}
