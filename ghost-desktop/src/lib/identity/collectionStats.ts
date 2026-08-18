/**
 * Collection stats source.
 *
 * Milestones read a CollectionStats snapshot (see milestones.ts). The clean,
 * always-available signal today is which themes the user has visited: the
 * Personalize stage records every theme the active-theme selection lands on, so
 * themesVisited is derived from that ledger. The remaining task-shaped signals
 * (tasksCompleted, firstDelegated, firstScheduled, approvalsGranted) do not yet
 * have a single durable client-side source, so they are surfaced from an
 * optional progress ledger that the app can increment over time. Until those are
 * wired to the live task engine they simply stay at zero, leaving their
 * milestones locked rather than falsely unlocked.
 */
import type { CollectionStats } from "./milestones";

const THEMES_VISITED_KEY = "vance:themes-visited";
const PROGRESS_KEY = "vance:progress";

interface ProgressLedger {
  tasksCompleted?: number;
  firstDelegated?: boolean;
  firstScheduled?: boolean;
  approvalsGranted?: number;
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota / unavailable */
  }
}

/** Record that a theme was visited. Returns the new distinct-theme count. */
export function recordThemeVisited(themeId: string): number {
  const list = safeReadJson<string[]>(THEMES_VISITED_KEY);
  const set = new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
  set.add(themeId);
  safeWriteJson(THEMES_VISITED_KEY, [...set]);
  return set.size;
}

function themesVisitedCount(): number {
  const list = safeReadJson<string[]>(THEMES_VISITED_KEY);
  if (!Array.isArray(list)) return 0;
  return new Set(list.filter((x) => typeof x === "string")).size;
}

/** Read the current best-effort stats snapshot for milestone evaluation. */
export function readCollectionStats(): CollectionStats {
  const p = safeReadJson<ProgressLedger>(PROGRESS_KEY) ?? {};
  return {
    tasksCompleted: typeof p.tasksCompleted === "number" ? p.tasksCompleted : 0,
    firstDelegated: p.firstDelegated === true,
    firstScheduled: p.firstScheduled === true,
    themesVisited: themesVisitedCount(),
    approvalsGranted: typeof p.approvalsGranted === "number" ? p.approvalsGranted : 0,
  };
}
