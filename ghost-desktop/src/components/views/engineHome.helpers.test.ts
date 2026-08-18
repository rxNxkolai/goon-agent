import { describe, expect, it } from "vitest";
import {
  agoLabel,
  approvalRowTitle,
  clockLabel,
  displayName,
  greetingWord,
  mapActivityRows,
  mapAwayRuns,
  nextModelTier,
  overnightFinished,
} from "./engineHome.helpers";
import type { TaskV2 } from "../../hooks/useTasksV2";
import type { NightshiftRun } from "../../hooks/useAutonomy";

describe("greetingWord", () => {
  it("splits the day at 5, 12, 18, and midnight", () => {
    expect(greetingWord(6)).toBe("Morning");
    expect(greetingWord(13)).toBe("Afternoon");
    expect(greetingWord(21)).toBe("Evening");
    expect(greetingWord(2)).toBe("Late");
    expect(greetingWord(0)).toBe("Late");
  });
});

describe("agoLabel", () => {
  it("picks the largest sensible unit", () => {
    const now = 1_000_000_000_000;
    expect(agoLabel(now, now - 42_000)).toBe("42s");
    expect(agoLabel(now, now - 12 * 60_000)).toBe("12m");
    expect(agoLabel(now, now - 3 * 3_600_000)).toBe("3h");
    expect(agoLabel(now, now - 2 * 86_400_000)).toBe("2d");
  });
});

describe("displayName", () => {
  it("greets a person, never a domain", () => {
    expect(displayName("ada.lovelace@example.com")).toBe("Ada");
    expect(displayName("nikolai@x.com")).toBe("Nikolai");
    expect(displayName("first.last@x.com")).toBe("First");
  });

  it("prefers an explicit name and takes its first word", () => {
    expect(displayName("dev@example.com", "Nikolai S")).toBe("Nikolai");
    expect(displayName(null, "  ")).toBeNull();
    expect(displayName(null)).toBeNull();
  });
});

describe("nextModelTier", () => {
  it("cycles auto -> eco local -> standard cloud -> auto", () => {
    expect(nextModelTier("auto")).toBe("eco local");
    expect(nextModelTier("eco local")).toBe("standard cloud");
    expect(nextModelTier("standard cloud")).toBe("auto");
  });
});

describe("mapAwayRuns + overnightFinished", () => {
  const run = (over: Partial<NightshiftRun>): NightshiftRun => ({
    id: "r1", source: "schedule", source_id: "s1", task_id: "t1",
    status: "dispatched", ts: 1_752_690_000, ...over,
  });
  const task = (over: Partial<TaskV2>): TaskV2 => ({
    id: "t1", title: "x", state: "completed",
    created_at: "2026-07-17T02:00:00", updated_at: "2026-07-17T02:04:00",
    ...over,
  } as TaskV2);

  it("resolves loop names, counts held fires, and counts real finishes", () => {
    const g = mapAwayRuns(
      [run({}), run({ id: "r2", status: "outside_window", task_id: null })],
      { s1: "Morning brief" },
    );
    expect(g.rows[0].title).toBe("Morning brief");
    expect(g.rows[0].timeLabel).toBe(clockLabel(1_752_690_000));
    expect(g.heldCount).toBe(1);
    expect(overnightFinished(g, [task({})])).toBe(1);
    expect(overnightFinished(g, [task({ state: "running" })])).toBe(0);
    expect(overnightFinished(g, null)).toBe(0);
  });
});

describe("approvalRowTitle", () => {
  it("humanizes the kind and appends a payload hint", () => {
    expect(approvalRowTitle({ id: "a", task_id: "t", kind: "send_email", payload: { subject: "Meridian reply" }, created_at: 0 }))
      .toBe("Send email · Meridian reply");
    expect(approvalRowTitle({ id: "a", task_id: "t", kind: "delete_file", payload: null, created_at: 0 }))
      .toBe("Delete file");
  });
});

describe("mapActivityRows (single source of truth)", () => {
  const nowMs = Date.parse("2026-07-16T20:44:00");
  const task = (over: Partial<TaskV2>): TaskV2 => ({
    id: "t1", title: "Pricing page", state: "running",
    created_at: "2026-07-16T20:41:00", updated_at: "2026-07-16T20:43:00",
    ...over,
  } as TaskV2);

  it("puts running and blocked in now with elapsed times and plain reasons", () => {
    const { now } = mapActivityRows({
      tasks: [
        task({}),
        task({ id: "t2", state: "waiting_input", title: "Needs a file" }),
      ],
      approvals: [],
      nowMs,
    });
    expect(now.map((r) => r.kind)).toEqual(["running", "blocked"]);
    expect(now[0].timeLabel).toBe("3m");
    expect(now[1].reason).toBe("waiting on input");
  });

  it("names a budget pause and passes the raw status through", () => {
    const { now } = mapActivityRows({
      tasks: [
        task({ raw_status: "running" }),
        task({ id: "t2", state: "blocked", raw_status: "cost_capped", title: "Deep research" }),
      ],
      approvals: [],
      nowMs,
    });
    expect(now[1].reason).toBe("hit its budget");
    expect(now[1].rawStatus).toBe("cost_capped");
    expect(now[0].rawStatus).toBe("running");
  });

  it("never renders stale pending backlog on Home", () => {
    const { now, today } = mapActivityRows({
      tasks: [task({ id: "stale", state: "pending", created_at: "2026-07-12T10:00:00" })],
      approvals: [],
      nowMs,
    });
    expect(now).toEqual([]);
    expect(today).toEqual([]);
  });

  it("routes held tasks to the Governor count only, never as rows", () => {
    const { now, today, governorCount } = mapActivityRows({
      tasks: [
        task({ id: "held", state: "waiting_approval" }),
        task({ id: "heldDone", state: "completed", updated_at: "2026-07-16T19:00:00" }),
      ],
      approvals: [
        { id: "a1", task_id: "held", kind: "send_email", payload: null, created_at: 0 },
        { id: "a2", task_id: "heldDone", kind: "post_content", payload: null, created_at: 0 },
      ],
      nowMs,
    });
    expect(now).toEqual([]);
    expect(today).toEqual([]);
    expect(governorCount).toBe(2);
  });

  it("keeps done to today only, newest first, clock-stamped", () => {
    const { today } = mapActivityRows({
      tasks: [
        task({ id: "old", state: "completed", updated_at: "2026-07-10T10:00:00" }),
        task({ id: "d1", state: "completed", updated_at: "2026-07-16T15:02:00", title: "Rewrite" }),
        task({ id: "d2", state: "failed", updated_at: "2026-07-16T11:47:00", title: "Sweep", error: "cost capped" }),
      ],
      approvals: [],
      nowMs,
    });
    expect(today.map((r) => r.id)).toEqual(["d1", "d2"]);
    expect(today[0].timeLabel).toBe("15:02");
    expect(today[1].kind).toBe("failed");
    expect(today[1].reason).toBe("cost capped");
  });
});
