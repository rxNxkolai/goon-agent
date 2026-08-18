/**
 * Milestones — collectibles you earn by using Vance rather than by paying.
 *
 * Each milestone watches one field of CollectionStats and, once its threshold
 * is met, unlocks one collectible (a wardrobe item or a personality). The logic
 * here is pure: evaluateMilestones takes a snapshot of stats plus the ids the
 * user already owns and returns the unlock ids that are newly earned. Persisting
 * those is the ownership store's job (see ownership.ts).
 */

// A snapshot of the user's progress. Sourced best-effort from whatever the app
// can observe (task history, scheduler, approvals). Missing signals stay at
// their zero value, so the matching milestones simply remain locked.
export interface CollectionStats {
  tasksCompleted: number;
  firstDelegated: boolean;
  firstScheduled: boolean;
  themesVisited: number;
  approvalsGranted: number;
}

// A requirement is either a numeric threshold on a counted stat or a boolean
// flag that must be true.
type CountStat = "tasksCompleted" | "themesVisited" | "approvalsGranted";
type FlagStat = "firstDelegated" | "firstScheduled";

type Requirement =
  | { kind: "count"; stat: CountStat; atLeast: number }
  | { kind: "flag"; stat: FlagStat };

export interface Milestone {
  id: string;
  label: string;
  // Human-readable requirement shown in the Collection grid.
  requirement: string;
  // The collectible id (wardrobe item or personality) this milestone unlocks.
  unlocks: string;
  test: Requirement;
}

export const MILESTONES: Milestone[] = [
  {
    id: "first-task",
    label: "First Light",
    requirement: "Complete your first task",
    unlocks: "fx-idea-spark",
    test: { kind: "count", stat: "tasksCompleted", atLeast: 1 },
  },
  {
    id: "first-delegation",
    label: "Handed Off",
    requirement: "Delegate a task to Vance",
    unlocks: "held-magnifier",
    test: { kind: "flag", stat: "firstDelegated" },
  },
  {
    id: "first-schedule",
    label: "On the Clock",
    requirement: "Schedule your first task",
    unlocks: "fx-zzz",
    test: { kind: "flag", stat: "firstScheduled" },
  },
  {
    id: "ten-tasks",
    label: "Getting Things Done",
    requirement: "Complete 10 tasks",
    unlocks: "worn-reading-glasses",
    test: { kind: "count", stat: "tasksCompleted", atLeast: 10 },
  },
  {
    id: "theme-explorer",
    label: "Interior Decorator",
    requirement: "Try five themes",
    unlocks: "ground-rug",
    test: { kind: "count", stat: "themesVisited", atLeast: 5 },
  },
  {
    id: "trusted-hand",
    label: "Trusted Hand",
    requirement: "Approve five of Vance's actions",
    unlocks: "fx-twinkle",
    test: { kind: "count", stat: "approvalsGranted", atLeast: 5 },
  },
  {
    id: "fifty-tasks",
    label: "Workhorse",
    requirement: "Complete 50 tasks",
    unlocks: "held-watering-can",
    test: { kind: "count", stat: "tasksCompleted", atLeast: 50 },
  },
];

/** Pure: is this milestone's requirement satisfied by the given stats? */
export function isMilestoneMet(m: Milestone, stats: CollectionStats): boolean {
  if (m.test.kind === "flag") {
    return stats[m.test.stat] === true;
  }
  return stats[m.test.stat] >= m.test.atLeast;
}

/**
 * Pure: given current stats and the ids already owned, return the unlock ids of
 * milestones that are now met but not yet owned. De-duplicated, in milestone
 * order.
 */
export function evaluateMilestones(stats: CollectionStats, owned: string[]): string[] {
  const have = new Set(owned);
  const newly: string[] = [];
  for (const m of MILESTONES) {
    if (isMilestoneMet(m, stats) && !have.has(m.unlocks)) {
      have.add(m.unlocks);
      newly.push(m.unlocks);
    }
  }
  return newly;
}
