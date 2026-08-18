/**
 * Vance — useTheme hook. Returns the active theme and a setter.
 *
 * If consumed outside the provider (early renders, tests), falls back to
 * the default preset so reads never throw.
 */

import { useContext } from "react";
import { ThemeContext, type ThemeContextValue } from "./themeContext";
import { THEMES, DEFAULT_THEME_ID, getThemeById } from "../lib/themes/presets";

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx) return ctx;
  return {
    themes: THEMES,
    activeId: DEFAULT_THEME_ID,
    activeTheme: getThemeById(DEFAULT_THEME_ID),
    setActiveTheme: () => undefined,
  };
}
