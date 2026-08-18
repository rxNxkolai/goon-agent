import { describe, expect, it } from "vitest";
import {
  EFFORT_LEVELS,
  RAIL_ITEMS,
  barcodePattern,
  buildTrayItems,
  burnTone,
  clusterModel,
  effortFromWheel,
  formatUsd,
  isSuspiciouslyRound,
  moveIndex,
  nextEffort,
  pushTailLines,
  receiptPrintLines,
  sealForAgentName,
  spendRingDash,
  tailTimeLabel,
} from "./engineLogic";

describe("nextEffort", () => {
  it("cycles low -> balanced -> max -> low", () => {
    expect(nextEffort("low")).toBe("balanced");
    expect(nextEffort("balanced")).toBe("max");
    expect(nextEffort("max")).toBe("low");
  });

  it("covers every level exactly once", () => {
    expect(EFFORT_LEVELS).toHaveLength(3);
    expect(new Set(EFFORT_LEVELS).size).toBe(3);
  });
});

describe("effortFromWheel", () => {
  it("wheel up raises effort and clamps at max", () => {
    expect(effortFromWheel("low", -100)).toBe("balanced");
    expect(effortFromWheel("balanced", -1)).toBe("max");
    expect(effortFromWheel("max", -50)).toBe("max");
  });

  it("wheel down lowers effort and clamps at low", () => {
    expect(effortFromWheel("max", 100)).toBe("balanced");
    expect(effortFromWheel("low", 5)).toBe("low");
    expect(effortFromWheel("balanced", 0)).toBe("balanced");
  });
});

describe("spendRingDash", () => {
  it("maps a partial month onto the circumference", () => {
    const { dash, gap } = spendRingDash(2.41, 15, 44);
    expect(dash).toBeCloseTo(7.07, 2);
    expect(dash + gap).toBeCloseTo(44, 2);
  });

  it("clamps overspend to a full ring", () => {
    expect(spendRingDash(20, 15, 44).dash).toBe(44);
  });

  it("renders empty for a missing or zero cap instead of inventing a fraction", () => {
    expect(spendRingDash(2, 0, 44).dash).toBe(0);
    expect(spendRingDash(2, Number.NaN, 44).dash).toBe(0);
    expect(spendRingDash(-1, 15, 44).dash).toBe(0);
  });
});

describe("clusterModel honesty", () => {
  it("hides the ring entirely when no budget exists", () => {
    const m = clusterModel({ sandboxActive: true, spend: null, killAvailable: true, killPaused: false });
    expect(m.showRing).toBe(false);
    expect(m.ringAmount).toBe("");
  });

  it("disables the kill switch when the backend route is missing", () => {
    const m = clusterModel({ sandboxActive: false, spend: null, killAvailable: false, killPaused: false });
    expect(m.killDisabled).toBe(true);
    expect(m.killTooltip).toMatch(/unavailable/);
  });

  it("labels pause vs resume from the real killswitch state", () => {
    const paused = clusterModel({ sandboxActive: false, spend: null, killAvailable: true, killPaused: true });
    expect(paused.killTooltip).toMatch(/^Resume/);
    const live = clusterModel({ sandboxActive: false, spend: null, killAvailable: true, killPaused: false });
    expect(live.killTooltip).toMatch(/^Pause/);
  });

  it("builds the ring tooltip only from present values", () => {
    const m = clusterModel({
      sandboxActive: true,
      spend: { monthUsd: 2.41, capUsd: 15, todayUsd: 0.19, nextFireLabel: "02:00" },
      killAvailable: true,
      killPaused: false,
    });
    expect(m.ringAmount).toBe("$2.41");
    expect(m.ringTooltip).toBe("July $2.41 of $15.00 · today $0.19 · next fire 02:00");
    const bare = clusterModel({
      sandboxActive: true,
      spend: { monthUsd: 1, capUsd: 10 },
      killAvailable: true,
      killPaused: false,
    });
    expect(bare.ringTooltip).toBe("July $1.00 of $10.00");
  });
});

describe("RAIL_ITEMS", () => {
  it("is exactly the five YC tabs in demo order", () => {
    expect(RAIL_ITEMS.map((r) => r.view)).toEqual(["home", "agents", "tasks", "automations", "settings"]);
  });
});

describe("sealForAgentName", () => {
  it("maps persona names case-insensitively and rejects unknowns", () => {
    expect(sealForAgentName("Iris")).toBe("iris");
    expect(sealForAgentName(" REX ")).toBe("rex");
    expect(sealForAgentName("Bob the builder")).toBeNull();
    expect(sealForAgentName(null)).toBeNull();
  });
});

describe("formatUsd", () => {
  it("formats to two decimals and survives bad input", () => {
    expect(formatUsd(2.41)).toBe("$2.41");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(Number.NaN)).toBe("$0.00");
  });
});

describe("buildTrayItems", () => {
  const NOW = 1_000_000_000 * 1000; // ms

  it("merges both feeds oldest-first with stable keys", () => {
    const items = buildTrayItems(
      [{ id: "ap1", task_id: "task_abcdef1234567890", kind: "draft", payload: { subject: "Weekly digest" }, created_at: 999_999_900 }],
      [{ approvalId: "br1", toolName: "send_email", risk: "high", ageSeconds: 30 }],
      NOW,
    );
    expect(items.map((i) => i.key)).toEqual(["autonomy-ap1", "bridge-br1"]);
    expect(items[0].title).toBe("Draft · Weekly digest");
    expect(items[0].tag).toBe("task_abcdef1");
    expect(items[1].title).toBe("Send email");
    expect(items[1].tag).toBe("high risk");
    // bridge createdAt is derived from its age
    expect(items[1].createdAt).toBe(999_999_970);
  });

  it("titles a payload-less approval by its kind alone", () => {
    const items = buildTrayItems(
      [{ id: "a", task_id: "", kind: "archive_batch", payload: null, created_at: 1 }],
      [],
      NOW,
    );
    expect(items[0].title).toBe("Archive batch");
    expect(items[0].tag).toBe("");
  });

  it("handles null feeds and clamps negative bridge ages", () => {
    expect(buildTrayItems(null, undefined, NOW)).toEqual([]);
    const [b] = buildTrayItems([], [{ approvalId: "x", toolName: "t", risk: "", ageSeconds: -5 }], NOW);
    expect(b.createdAt).toBe(1_000_000_000);
  });
});

describe("pushTailLines", () => {
  it("filters heartbeat noise and empty messages, keeps order", () => {
    const out = pushTailLines(
      [{ ts: 1, level: "info", message: "started" }],
      [
        { ts: 2, level: "debug", message: "heartbeat" },
        { ts: 3, level: "info", message: "step ok" },
        { ts: 4, level: "info", message: "   " },
      ],
    );
    expect(out.map((l) => l.message)).toEqual(["started", "step ok"]);
  });

  it("caps from the front so the newest lines survive", () => {
    const prev = Array.from({ length: 299 }, (_, i) => ({ ts: i, level: "info", message: `l${i}` }));
    const out = pushTailLines(prev, [
      { ts: 900, level: "info", message: "a" },
      { ts: 901, level: "info", message: "b" },
    ]);
    expect(out).toHaveLength(300);
    expect(out[out.length - 1].message).toBe("b");
    expect(out[0].message).toBe("l1");
  });
});

describe("tailTimeLabel", () => {
  it("pads to HH:MM:SS", () => {
    const label = tailTimeLabel(new Date(2026, 6, 18, 9, 5, 7).getTime() / 1000);
    expect(label).toBe("09:05:07");
  });
});

describe("receiptPrintLines", () => {
  it("prints only fields the receipt actually has, in order", () => {
    const lines = receiptPrintLines({
      final_status: "succeeded",
      evidence: { verdict: "verified_success" },
      steps: [{ kind: "nightshift", summary: "dispatched under scope", cost_usd: 0 }],
      usage_real: { present: true, tokens_in: 900, tokens_out: 100, cost_usd: 0.04 },
      actions: { tools_used: ["browser"] },
    });
    expect(lines.map((l) => l.label)).toEqual(["status", "verdict", "nightshift", "tokens", "cost", "tools"]);
    expect(lines.find((l) => l.key === "cost")?.value).toBe("$0.04");
    expect(lines.find((l) => l.key === "tokens")?.value).toBe("1000");
  });

  it("falls back to estimated usage and labels it est", () => {
    const lines = receiptPrintLines({
      tokens_and_cost: { total_tokens_estimated: 420, estimated_cost_usd: 0.01 },
    });
    expect(lines.map((l) => l.label)).toEqual(["tokens est", "cost est"]);
  });

  it("caps steps and reports the remainder honestly", () => {
    const steps = Array.from({ length: 11 }, (_, i) => ({ kind: "usage", summary: `s${i}` }));
    const lines = receiptPrintLines({ steps });
    expect(lines.filter((l) => l.key.startsWith("step-")).length).toBe(9);
    expect(lines.find((l) => l.key === "step-more")?.value).toContain("3 more steps");
  });

  it("returns nothing for a missing receipt", () => {
    expect(receiptPrintLines(null)).toEqual([]);
  });
});

describe("barcodePattern", () => {
  it("is deterministic per id and bounded 1..3", () => {
    const a = barcodePattern("task_abc123");
    expect(a).toEqual(barcodePattern("task_abc123"));
    expect(a).toHaveLength(28);
    expect(a.every((w) => w >= 1 && w <= 3)).toBe(true);
    expect(barcodePattern("task_zzz999")).not.toEqual(a);
  });
});

describe("isSuspiciouslyRound", () => {
  it("stamps round cents and round token counts only", () => {
    expect(isSuspiciouslyRound(0.1, null)).toBe(true);
    expect(isSuspiciouslyRound(0.04, null)).toBe(false);
    expect(isSuspiciouslyRound(null, 2000)).toBe(true);
    expect(isSuspiciouslyRound(null, 2001)).toBe(false);
    expect(isSuspiciouslyRound(0, 0)).toBe(false);
  });
});

describe("burnTone", () => {
  it("reserves red for the real backend cap and warms past a cent", () => {
    expect(burnTone(0.4, "cost_capped")).toBe("capped");
    expect(burnTone(0.02, "running")).toBe("warm");
    expect(burnTone(0.004, "running")).toBe("cool");
    expect(burnTone(null, null)).toBe("cool");
  });
});

describe("moveIndex", () => {
  it("selects an end when nothing is selected", () => {
    expect(moveIndex(-1, 1, 4)).toBe(0);
    expect(moveIndex(-1, -1, 4)).toBe(3);
  });

  it("steps and clamps without wrapping", () => {
    expect(moveIndex(0, 1, 4)).toBe(1);
    expect(moveIndex(3, 1, 4)).toBe(3);
    expect(moveIndex(0, -1, 4)).toBe(0);
  });

  it("returns -1 for an empty list and recovers from a stale index", () => {
    expect(moveIndex(2, 1, 0)).toBe(-1);
    expect(moveIndex(9, 1, 3)).toBe(0);
  });
});
