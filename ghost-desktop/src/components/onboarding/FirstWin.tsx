/**
 * FirstWin - onboarding completion flag (single source of truth).
 *
 * The first-run experience now lives in WorkforceOnboarding.tsx. The old
 * "open calculator" first-win demo (and its SSE stream hook) were removed: that
 * demo could white-screen and no longer fits the workforce-led setup.
 *
 * What remains here are the localStorage flag helpers that gate onboarding:
 *   - firstWinShouldShow()  -> true until setup is finished once
 *   - markFirstWinDone()    -> persists the "done" flag
 *
 * These are intentionally kept in this file (and under this key) so the "done"
 * state stays single-sourced and backward compatible with users who already
 * completed onboarding under the previous build.
 *
 * House style: no em dashes.
 */

/** localStorage key. Unchanged so existing users are not re-onboarded. */
export const FIRST_WIN_KEY = "vance:onboarding:done";

/** True until the user finishes (or skips) onboarding once. */
export function firstWinShouldShow(): boolean {
  try {
    return localStorage.getItem(FIRST_WIN_KEY) !== "1";
  } catch {
    // No storage (locked-down context): do not block the app on a modal.
    return false;
  }
}

/** Persist that onboarding is complete so it does not reappear. */
export function markFirstWinDone(): void {
  try {
    localStorage.setItem(FIRST_WIN_KEY, "1");
  } catch {
    /* noop: storage unavailable */
  }
}
