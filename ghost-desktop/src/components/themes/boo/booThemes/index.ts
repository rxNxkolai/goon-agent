import type { ThemeId } from "../../../../lib/themes/presets";
import type { BooThemeConfig } from "./types";
import { vance } from "./vance";
import { night } from "./night";
import { library } from "./library";
import { garden } from "./garden";
import { studio } from "./studio";
import { flower } from "./flower";
import { cosmic } from "./cosmic";
import { warm } from "./warm";
import { ocean } from "./ocean";
import { dark } from "./dark";

/** Per-theme Boo content registry. One file per theme (parallel-edit safe). */
export const BOO_THEMES: Record<ThemeId, BooThemeConfig> = {
  vance, night, library, garden, studio, flower, cosmic, warm, ocean, dark,
};

export type { BooThemeConfig } from "./types";
