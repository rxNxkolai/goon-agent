/**
 * paletteHelpers — slash-command definitions + extended section types for the
 * upgraded CommandPalette (UI revamp 2026-06-15).
 *
 * Kept separate so CommandPalette.tsx stays under 500 lines and this file
 * is independently editable without touching the shared commands registry.
 *
 * Slash commands are synthetic entries that mimic the Command interface but
 * carry a `slash` flag so the palette can render them with a "/" prefix.
 * They all fall into the "Actions" section so they slot naturally after
 * the registry's existing Actions.
 */

import type { ReactNode } from "react";
import { createElement } from "react";
import {
  IconSearch,
  IconEdit,
  IconCalendar,
  IconSparkles,
} from "@tabler/icons-react";
import type { CommandView } from "../../lib/commands";

export type PaletteSection = "Recent" | "Navigation" | "Actions" | "Chats" | "Receipts" | "Settings";

export const SECTION_ORDER: PaletteSection[] = [
  "Recent",
  "Navigation",
  "Actions",
  "Chats",
  "Receipts",
  "Settings",
];

const ic = (Comp: typeof IconSearch): ReactNode =>
  createElement(Comp, { size: 16, stroke: 1.5 });

export interface PaletteEntry {
  id: string;
  title: string;
  section: PaletteSection;
  keywords: string[];
  icon?: ReactNode;
  /** Compact keycap hint rendered right-aligned (e.g. "⌘K"). */
  hint?: string;
  /** True when this entry was typed as "/command". */
  slash?: boolean;
  run: (nav: (view: CommandView) => void) => void;
}

/**
 * Slash commands that appear when the user types "/" or a specific slash token.
 * They dispatch the existing ghost:new-chat event with a prompt-hint payload
 * so the chat input pre-fills the intent without inventing new endpoints.
 */
export const SLASH_COMMANDS: PaletteEntry[] = [
  {
    id: "slash-research",
    title: "/research",
    section: "Actions",
    slash: true,
    keywords: ["research", "look up", "find info", "investigate", "search web"],
    icon: ic(IconSearch),
    hint: "/",
    run: (nav) => {
      nav("home");
      try {
        window.dispatchEvent(
          new CustomEvent("ghost:new-chat", {
            detail: { prefill: "/research " },
          })
        );
      } catch { /* no-op */ }
    },
  },
  {
    id: "slash-draft",
    title: "/draft",
    section: "Actions",
    slash: true,
    keywords: ["draft", "write", "compose", "email", "message", "document"],
    icon: ic(IconEdit),
    hint: "/",
    run: (nav) => {
      nav("home");
      try {
        window.dispatchEvent(
          new CustomEvent("ghost:new-chat", {
            detail: { prefill: "/draft " },
          })
        );
      } catch { /* no-op */ }
    },
  },
  {
    id: "slash-schedule",
    title: "/schedule",
    section: "Actions",
    slash: true,
    keywords: ["schedule", "calendar", "meeting", "remind", "book", "event"],
    icon: ic(IconCalendar),
    hint: "/",
    run: (nav) => {
      nav("home");
      try {
        window.dispatchEvent(
          new CustomEvent("ghost:new-chat", {
            detail: { prefill: "/schedule " },
          })
        );
      } catch { /* no-op */ }
    },
  },
  {
    id: "slash-clean",
    title: "/clean",
    section: "Actions",
    slash: true,
    keywords: ["clean", "tidy", "organize", "clear", "declutter", "sort"],
    icon: ic(IconSparkles),
    hint: "/",
    run: (nav) => {
      nav("home");
      try {
        window.dispatchEvent(
          new CustomEvent("ghost:new-chat", {
            detail: { prefill: "/clean " },
          })
        );
      } catch { /* no-op */ }
    },
  },
];

/**
 * Wrap matched query tokens inside the title string with <mark> spans so the
 * palette can render fuzzy-match highlights. Returns an array of plain-string
 * and highlighted-segment objects that the renderer maps to JSX.
 */
export type Segment = { text: string; highlight: boolean };

export function highlightSegments(title: string, query: string): Segment[] {
  const q = query.trim().toLowerCase();
  if (!q) return [{ text: title, highlight: false }];

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [{ text: title, highlight: false }];

  // Build a regex that matches any token (longest-first to avoid partial clobber).
  const escaped = [...tokens]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");

  const parts = title.split(re);
  const lcTitle = title.toLowerCase();
  return parts.map((part) => ({
    text: part,
    highlight: tokens.some((t) => lcTitle.includes(t) && part.toLowerCase() === t),
  }));
}
