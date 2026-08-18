/**
 * Vance — ThemeContext singleton.
 *
 * Lives in its own module so the provider component file stays
 * component-only (react-refresh/only-export-components).
 */

import { createContext } from "react";
import type { ThemeId, ThemePreset } from "../lib/themes/presets";

export interface ThemeContextValue {
  themes: ThemePreset[];
  activeId: ThemeId;
  activeTheme: ThemePreset;
  setActiveTheme: (id: ThemeId) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
