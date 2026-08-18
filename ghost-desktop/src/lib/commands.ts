/**
 * commands — the Vance command registry (QoL, UI revamp 2026-06-10).
 *
 * A flat list of commands the palette renders, fuzzy-filters, and runs. Each
 * command's run() receives a `nav` callback so it can route to a view without
 * the registry importing React or the App router. Navigation, conversation,
 * search, theme, and help live here so the palette stays a thin renderer.
 *
 * Keep this UI-only and side-effect-free at import time: commands dispatch the
 * existing window events (ghost:new-chat, ghost:navigate) and the uiEvents
 * helpers — they never touch hooks or data directly.
 */
import type { ReactNode } from "react";
import {
  IconHome, IconLayoutDashboard, IconUsers, IconShieldCheck, IconSettings,
  IconChecklist, IconBrain, IconPlus, IconSearch, IconPalette, IconKeyboard,
  IconBolt, IconPlug, IconUpload, IconScan, IconBuildingStore,
  IconPlayerPause, IconPlayerPlay, IconReceipt,
} from "@tabler/icons-react";
import { createElement } from "react";
import { openSearch, openShortcuts } from "./uiEvents";

/** Views the palette can navigate to — mirrors App's View union (kept loose to avoid a circular import). */
export type CommandView =
  | "home"
  | "tasks"
  | "agents"
  | "approvals"
  | "trust"
  | "memory"
  | "personalize"
  | "automations"
  | "connectors"
  | "import"
  | "context"
  | "marketplace"
  | "settings";

export type CommandSection = "Navigation" | "Actions";

export interface Command {
  id: string;
  title: string;
  section: CommandSection;
  /** Extra match terms beyond the title (synonyms, aliases). */
  keywords: string[];
  /** 16px tabler icon node, pre-rendered so the palette stays presentational. */
  icon?: ReactNode;
  /** Optional trailing hint shown right-aligned (e.g. a shortcut). */
  hint?: string;
  /** Perform the command. `nav` routes to a top-level view. */
  run: (nav: (view: CommandView) => void) => void;
}

const ic = (Comp: typeof IconHome): ReactNode =>
  createElement(Comp, { size: 16, stroke: 1.5 });

export const COMMANDS: Command[] = [
  // ── Navigation ──────────────────────────────────────────────────────────
  {
    id: "nav-home",
    title: "Go to Home",
    section: "Navigation",
    keywords: ["workspace", "chat", "conversation", "start"],
    icon: ic(IconHome),
    run: (nav) => nav("home"),
  },
  {
    id: "nav-work",
    title: "Go to Work",
    section: "Navigation",
    keywords: ["tasks", "activity", "automations", "jobs", "runs"],
    icon: ic(IconChecklist),
    run: (nav) => nav("tasks"),
  },
  {
    id: "nav-agents",
    title: "Go to Agents",
    section: "Navigation",
    keywords: ["studio", "personas", "team", "iris", "atlas", "rex"],
    icon: ic(IconUsers),
    run: (nav) => nav("agents"),
  },
  {
    id: "nav-trust",
    title: "Go to Trust",
    section: "Navigation",
    keywords: ["trust center", "receipts", "evidence", "audit", "safety"],
    icon: ic(IconShieldCheck),
    run: (nav) => nav("trust"),
  },
  {
    id: "nav-approvals",
    title: "Go to Approvals",
    section: "Navigation",
    keywords: ["approve", "approval center", "pending", "review", "queue"],
    icon: ic(IconLayoutDashboard),
    run: (nav) => nav("approvals"),
  },
  {
    id: "nav-memory",
    title: "Go to Memory",
    section: "Navigation",
    keywords: ["memory inbox", "notes", "recall", "context", "facts"],
    icon: ic(IconBrain),
    run: (nav) => nav("memory"),
  },
  {
    id: "nav-settings",
    title: "Go to Settings",
    section: "Navigation",
    keywords: ["preferences", "config", "account", "models", "connections"],
    icon: ic(IconSettings),
    run: (nav) => nav("settings"),
  },
  // Views hidden from the YC rail stay reachable here (rebuild Task 0).
  {
    id: "nav-automations",
    title: "Go to Automations",
    section: "Navigation",
    keywords: ["loops", "schedules", "triggers", "playbooks", "nightshift", "governor", "kill switch"],
    icon: ic(IconBolt),
    run: (nav) => nav("automations"),
  },
  {
    id: "nav-connections",
    title: "Go to Connections",
    section: "Navigation",
    keywords: ["connectors", "google", "gmail", "calendar", "integrations"],
    icon: ic(IconPlug),
    run: (nav) => nav("connectors"),
  },
  {
    id: "nav-import",
    title: "Go to Import",
    section: "Navigation",
    keywords: ["upload", "files", "bring data"],
    icon: ic(IconUpload),
    run: (nav) => nav("import"),
  },
  {
    id: "nav-context",
    title: "Go to Context",
    section: "Navigation",
    keywords: ["scan", "workspace context", "secrets"],
    icon: ic(IconScan),
    run: (nav) => nav("context"),
  },
  {
    id: "nav-marketplace",
    title: "Go to Marketplace",
    section: "Navigation",
    keywords: ["skills", "store", "install"],
    icon: ic(IconBuildingStore),
    run: (nav) => nav("marketplace"),
  },
  {
    id: "nav-personalize",
    title: "Go to Personalize",
    section: "Navigation",
    keywords: ["themes", "personality", "boos", "appearance"],
    icon: ic(IconPalette),
    run: (nav) => nav("personalize"),
  },

  // ── Actions ─────────────────────────────────────────────────────────────
  {
    id: "act-new-chat",
    title: "New conversation",
    section: "Actions",
    keywords: ["new chat", "start", "compose", "fresh", "blank"],
    icon: ic(IconPlus),
    run: (nav) => {
      nav("home");
      try { window.dispatchEvent(new CustomEvent("ghost:new-chat")); } catch { /* no-op */ }
    },
  },
  {
    id: "act-search",
    title: "Search conversations",
    section: "Actions",
    keywords: ["find", "lookup", "search chats", "history"],
    icon: ic(IconSearch),
    run: () => openSearch(),
  },
  {
    id: "act-theme",
    title: "Switch theme",
    section: "Actions",
    keywords: ["appearance", "personalization", "dark", "light", "color", "palette"],
    icon: ic(IconPalette),
    run: (nav) => {
      nav("personalize");
    },
  },
  {
    id: "act-shortcuts",
    title: "Open keyboard shortcuts",
    section: "Actions",
    keywords: ["help", "keys", "cheatsheet", "hotkeys", "bindings"],
    icon: ic(IconKeyboard),
    hint: "?",
    run: () => openShortcuts(),
  },
  // Brief Phase 4 palette items. "Toggle sandbox" is deliberately absent:
  // the live flags are boot-time env config with no backend setter, and a
  // switch that does nothing is a lie.
  {
    id: "act-open-receipts",
    title: "Open receipts",
    section: "Actions",
    keywords: ["work ledger", "evidence", "proof", "tasks", "runs"],
    icon: ic(IconReceipt),
    run: (nav) => nav("tasks"),
  },
  {
    id: "act-pause-all",
    title: "Pause all agents",
    section: "Actions",
    keywords: ["kill switch", "governor", "stop", "halt", "freeze", "autonomy"],
    icon: ic(IconPlayerPause),
    run: () => {
      try { window.dispatchEvent(new CustomEvent("vance:pause-all")); } catch { /* no-op */ }
    },
  },
  {
    id: "act-resume-all",
    title: "Resume all agents",
    section: "Actions",
    keywords: ["kill switch", "governor", "unpause", "start", "autonomy"],
    icon: ic(IconPlayerPlay),
    run: () => {
      try { window.dispatchEvent(new CustomEvent("vance:resume-all")); } catch { /* no-op */ }
    },
  },
];

/**
 * Fuzzy-ish filter: a query matches a command if every whitespace-separated
 * token is a substring of the command's searchable text (title + keywords +
 * section). Empty query returns everything. Order is preserved (registry
 * order), which keeps Navigation above Actions and items stable as you type.
 */
export function filterCommands(commands: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const tokens = q.split(/\s+/).filter(Boolean);
  return commands.filter((c) => {
    const hay = `${c.title} ${c.keywords.join(" ")} ${c.section}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}
