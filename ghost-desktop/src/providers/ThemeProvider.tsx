/**
 * Vance — ThemeProvider (Phase 0 canonical).
 *
 * Owns the active theme. Applies its tokens to CSS custom properties on
 * <html> so any consumer that reads var(--bg), var(--ink), etc. picks up
 * the new theme instantly. Default = vance (warm off-white).
 *
 * Persistence: localStorage key "vance:active-theme-id". On first load
 * after upgrade, the legacy "vance:custom-themes" key is removed — the
 * theme creator was dissolved and custom themes are no longer supported.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  THEMES,
  CSS_VAR_MAP,
  DEFAULT_THEME_ID,
  getThemeById,
  isThemeId,
  type ThemeId,
  type ThemeTokens,
} from "../lib/themes/presets";
import { ThemeContext, type ThemeContextValue } from "./themeContext";

const ACTIVE_KEY = "vance:active-theme-id";
const LEGACY_CUSTOM_KEY = "vance:custom-themes";

function loadInitialId(): ThemeId {
  try {
    // One-shot migration: drop the legacy custom-themes key, no custom themes
    // in v3 — the theme creator was deleted.
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(LEGACY_CUSTOM_KEY);
    }
    let stored = typeof localStorage !== "undefined" ? localStorage.getItem(ACTIVE_KEY) : null;
    // "light" was removed as a duplicate of "vance" — remap any stored value.
    if (stored === "light") {
      stored = "vance";
      try { localStorage.setItem(ACTIVE_KEY, "vance"); } catch { /* noop */ }
    }
    // One-shot YC migration v2 (2026-07-17, dashboard brief): the working
    // design is now the flat near-black "dark" ramp. Move every machine there
    // once; switching afterward sticks (themes stay reachable via the palette).
    const YC_FLAG_V2 = "vance:yc-dark-migrated";
    try {
      if (typeof localStorage !== "undefined" && !localStorage.getItem(YC_FLAG_V2)) {
        localStorage.setItem(YC_FLAG_V2, "1");
        if (stored !== "dark") {
          stored = "dark";
          localStorage.setItem(ACTIVE_KEY, "dark");
        }
      }
    } catch { /* noop */ }
    if (stored && isThemeId(stored)) return stored;
  } catch {
    /* noop */
  }
  return DEFAULT_THEME_ID;
}

function applyTokens(tokens: ThemeTokens): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  (Object.keys(CSS_VAR_MAP) as (keyof ThemeTokens)[]).forEach((key) => {
    const cssVar = CSS_VAR_MAP[key];
    const value = tokens[key];
    if (value === undefined || value === null) {
      root.style.removeProperty(cssVar);
    } else {
      root.style.setProperty(cssVar, String(value));
    }
  });
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [activeId, setActiveIdState] = useState<ThemeId>(() => loadInitialId());

  const activeTheme = useMemo(() => getThemeById(activeId), [activeId]);

  // Mark html data-theme so global CSS can target [data-theme="night"] for
  // dark-only rules without re-running JS. Tokens themselves are the canonical
  // source; the attribute is just an escape hatch.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", activeId);
    applyTokens(activeTheme.tokens);
    try {
      localStorage.setItem(ACTIVE_KEY, activeId);
    } catch {
      /* noop */
    }
  }, [activeId, activeTheme]);

  const setActiveTheme = useCallback((id: ThemeId) => {
    setActiveIdState(id);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ themes: THEMES, activeId, activeTheme, setActiveTheme }),
    [activeId, activeTheme, setActiveTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
