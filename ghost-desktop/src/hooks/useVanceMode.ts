/**
 * useVanceMode — Simple / Dev / Your-Own density for the UI.
 *
 * The *authoritative* mode is the backend `VANCE_MODE` (surfaced via
 * diagnostics.runtime.vance_mode.active) — that drives real provider routing.
 * Backend switching is not live from the client, so this hook adds a **UI-only**
 * density override (localStorage) so a user can preview Dev/Your-Own surfaces
 * now. It NEVER changes backend behavior — purely how much detail the UI shows.
 *
 * `showDetail` is the single predicate components use to reveal diagnostic /
 * provider / technical detail (true for dev + your_own).
 */

import { useCallback, useEffect, useState } from "react";
import { useDiagnostics } from "./useDiagnostics";

export type VanceUiMode = "simple" | "dev" | "your_own";
const KEY = "vance:ui-mode";
const VALID: VanceUiMode[] = ["simple", "dev", "your_own"];

export const MODE_LABEL: Record<VanceUiMode, string> = {
  simple: "Simple",
  dev: "Dev",
  your_own: "Your Own",
};

function readOverride(): VanceUiMode | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && (VALID as string[]).includes(v) ? (v as VanceUiMode) : null;
  } catch { return null; }
}

export interface UseVanceModeReturn {
  /** Effective UI density mode (override ?? backend ?? simple). */
  mode: VanceUiMode;
  /** Authoritative backend mode (drives routing); read-only. */
  backendMode: VanceUiMode | null;
  /** True when the effective mode differs from the backend mode (UI preview). */
  isOverridden: boolean;
  /** Reveal diagnostic / provider / technical detail. */
  showDetail: boolean;
  /** Set the UI-only density override (does not change backend routing). */
  setMode: (m: VanceUiMode) => void;
  /** Clear the override → follow the backend mode. */
  clearOverride: () => void;
}

export function useVanceMode(): UseVanceModeReturn {
  const { diagnostics } = useDiagnostics();
  const raw = diagnostics?.vance_mode?.active;
  const backendMode: VanceUiMode | null =
    raw && (VALID as string[]).includes(raw) ? (raw as VanceUiMode) : null;

  const [override, setOverride] = useState<VanceUiMode | null>(() => readOverride());

  // Keep in sync if another surface changes the override.
  useEffect(() => {
    const sync = () => setOverride(readOverride());
    window.addEventListener("vance:ui-mode-changed", sync);
    return () => window.removeEventListener("vance:ui-mode-changed", sync);
  }, []);

  const setMode = useCallback((m: VanceUiMode) => {
    try { localStorage.setItem(KEY, m); } catch { /* noop */ }
    setOverride(m);
    window.dispatchEvent(new CustomEvent("vance:ui-mode-changed"));
  }, []);

  const clearOverride = useCallback(() => {
    try { localStorage.removeItem(KEY); } catch { /* noop */ }
    setOverride(null);
    window.dispatchEvent(new CustomEvent("vance:ui-mode-changed"));
  }, []);

  const mode: VanceUiMode = override ?? backendMode ?? "simple";
  return {
    mode,
    backendMode,
    isOverridden: override !== null && override !== backendMode,
    showDetail: mode !== "simple",
    setMode,
    clearOverride,
  };
}
