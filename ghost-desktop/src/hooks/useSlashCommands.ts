/**
 * useSlashCommands — Provides the full slash command registry for the
 * inline slash palette in the Vance composer.
 *
 * Returns grouped commands (recent, commands, actions, skills) plus
 * helpers for persisting recent selections to localStorage.
 *
 * V2: Adds scored filtering, context-aware curated defaults, and
 * /commands alias for the full browser mode.
 */

import { useMemo, useCallback, useState, useEffect } from "react";
import { MODELS } from "./useSettings";
import type { GhostSettings, AutonomyMode } from "./useSettings";

// ── Types ──────────────────────────────────────────────────────────────────────

export type SlashIconType = "command" | "skill" | "action" | "model" | "nav" | "autonomy";

export type SlashExecCtx = {
  navigate: (view: string) => void;
  updateSettings: (patch: Partial<GhostSettings>) => void;
  insertText: (s: string) => void;
};

export type SlashCommand = {
  id: string;
  token: string;
  label: string;
  hint?: string;
  icon: SlashIconType;
  kind: "command" | "sub" | "skill" | "action";
  keywords?: string[];
  execute?: (ctx: SlashExecCtx) => void;
  insertsToken?: boolean; // default true
  /** true if this is a user-enabled custom skill (non-preset) */
  isCustomSkill?: boolean;
};

export type SlashGroup = {
  id: "commands" | "actions" | "skills" | "recent";
  label: string;
  items: SlashCommand[];
};

// ── Recent ─────────────────────────────────────────────────────────────────────

const RECENT_KEY = "ghost_slash_recent";
const RECENT_MAX = 5;

function loadRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function saveRecent(ids: string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
  } catch { /* noop */ }
}

// ── Skills loader (mirrors SkillsView.tsx pattern) ─────────────────────────────

const SKILLS_KEY = "ghost_skills_v2";

type StoredSkill = {
  id: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  source: string;
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function loadEnabledSkills(): StoredSkill[] {
  try {
    const raw = localStorage.getItem(SKILLS_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as StoredSkill[];
    return all.filter((s) => s.enabled);
  } catch {
    return [];
  }
}

// ── Model commands ─────────────────────────────────────────────────────────────

function buildModelCommands(): SlashCommand[] {
  return MODELS.map((m) => ({
    id: `model-${m.id}`,
    token: `/model ${m.id}`,
    label: m.name,
    hint: `${m.provider} · ${m.tier}`,
    icon: "model" as SlashIconType,
    kind: "sub" as const,
    keywords: [m.id, m.provider, m.tier, "model", "switch", "llm", "ai"],
    insertsToken: false,
    execute: ({ updateSettings }: SlashExecCtx) => {
      updateSettings({ model: m.id, provider: m.provider });
    },
  }));
}

// ── Autonomy commands ──────────────────────────────────────────────────────────

const AUTONOMY_MODES: { mode: AutonomyMode; label: string; hint: string }[] = [
  { mode: "ASK_ALWAYS",   label: "Ask Always",   hint: "Confirms before every action" },
  { mode: "AUTO_SAFE",    label: "Auto Safe",     hint: "Auto-runs only low-risk actions" },
  { mode: "AUTO_MEDIUM",  label: "Auto Medium",   hint: "Auto-runs most actions" },
  { mode: "POWER",        label: "Power",         hint: "Fully autonomous — no gates" },
];

function buildAutonomyCommands(): SlashCommand[] {
  return AUTONOMY_MODES.map((a) => ({
    id: `autonomy-${a.mode}`,
    token: `/autonomy ${a.mode}`,
    label: a.label,
    hint: a.hint,
    icon: "autonomy" as SlashIconType,
    kind: "sub" as const,
    keywords: [a.mode.toLowerCase(), "autonomy", "mode", "trust", "auto", "permission"],
    insertsToken: false,
    execute: ({ updateSettings }: SlashExecCtx) => {
      updateSettings({ autonomyMode: a.mode });
    },
  }));
}

// ── Profile commands ───────────────────────────────────────────────────────────

const PROFILES: { tier: "fast" | "balanced" | "powerful"; label: string; hint: string }[] = [
  { tier: "fast",      label: "Fast",      hint: "Fastest response, lower cost" },
  { tier: "balanced",  label: "Balanced",  hint: "Quality and speed" },
  { tier: "powerful",  label: "Powerful",  hint: "Maximum capability" },
];

function buildProfileCommands(): SlashCommand[] {
  return PROFILES.map((pr) => ({
    id: `profile-${pr.tier}`,
    token: `/profile ${pr.tier}`,
    label: pr.label,
    hint: pr.hint,
    icon: "model" as SlashIconType,
    kind: "sub" as const,
    keywords: [pr.tier, "profile", "tier", "speed", "quality"],
    insertsToken: false,
    execute: ({ updateSettings }: SlashExecCtx) => {
      const best = MODELS.find((m) => m.tier === pr.tier);
      if (best) {
        updateSettings({ model: best.id, provider: best.provider, profile: pr.tier });
      }
    },
  }));
}

// ── Nav commands ───────────────────────────────────────────────────────────────

function buildNavCommands(): SlashCommand[] {
  return [
    {
      id: "nav-settings",
      token: "/settings",
      label: "Settings",
      hint: "Open settings panel",
      icon: "nav" as SlashIconType,
      kind: "command" as const,
      keywords: ["settings", "preferences", "config", "options"],
      insertsToken: false,
      execute: ({ navigate }: SlashExecCtx) => navigate("settings"),
    },
    {
      id: "nav-models",
      token: "/models",
      label: "Models",
      hint: "Browse available models",
      icon: "nav" as SlashIconType,
      kind: "command" as const,
      keywords: ["models", "providers", "ai", "llm", "switch"],
      insertsToken: false,
      execute: ({ navigate }: SlashExecCtx) => navigate("models"),
    },
    {
      id: "nav-skills",
      token: "/skills",
      label: "Skills",
      hint: "Manage skills library",
      icon: "nav" as SlashIconType,
      kind: "command" as const,
      keywords: ["skills", "capabilities", "extensions", "plugins"],
      insertsToken: false,
      execute: ({ navigate }: SlashExecCtx) => navigate("skills"),
    },
    {
      id: "nav-connect",
      token: "/connect",
      label: "Connect",
      hint: "Manage accounts and integrations",
      icon: "nav" as SlashIconType,
      kind: "command" as const,
      keywords: ["accounts", "connect", "integrations", "oauth", "link"],
      insertsToken: false,
      execute: ({ navigate }: SlashExecCtx) => navigate("accounts"),
    },
    {
      id: "nav-help",
      token: "/help",
      label: "Help",
      hint: "Open help and documentation",
      icon: "nav" as SlashIconType,
      kind: "command" as const,
      keywords: ["help", "docs", "documentation", "about", "guide"],
      insertsToken: false,
      execute: () => {
        window.dispatchEvent(new CustomEvent("ghost:help"));
      },
    },
  ];
}

// ── Agent commands (placeholder) ───────────────────────────────────────────────

function buildAgentCommands(): SlashCommand[] {
  return [
    {
      id: "agent-default",
      token: "/agent default",
      label: "Default Agent",
      hint: "More agents coming soon",
      icon: "command" as SlashIconType,
      kind: "sub" as const,
      keywords: ["agent", "default", "persona"],
      insertsToken: false,
      execute: () => { /* placeholder */ },
    },
  ];
}

// ── Action commands ────────────────────────────────────────────────────────────

function buildActionCommands(): SlashCommand[] {
  return [
    {
      id: "action-email",
      token: "/email",
      label: "Email",
      hint: "Draft or send an email",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["email", "draft", "send", "mail", "compose", "reply", "message"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Draft an email about "),
    },
    {
      id: "action-browser",
      token: "/browser",
      label: "Browser",
      hint: "Open a URL or search the web",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["browse", "browser", "web", "open", "url", "search", "find", "look up"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Open in browser: "),
    },
    {
      id: "action-calendar",
      token: "/calendar",
      label: "Calendar",
      hint: "Add an event to your calendar",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["calendar", "schedule", "event", "meeting", "reminder", "appointment"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Add this to my calendar: "),
    },
    {
      id: "action-files",
      token: "/files",
      label: "Files",
      hint: "Find files on your system",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["files", "finder", "search", "find", "documents", "look up", "research"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Find files matching: "),
    },
    {
      id: "action-research",
      token: "/research",
      label: "Research",
      hint: "Research a topic or question",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["research", "topic", "investigate", "study", "look up", "find"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Research this topic: "),
    },
    {
      id: "action-note",
      token: "/note",
      label: "Note",
      hint: "Save a note",
      icon: "action" as SlashIconType,
      kind: "action" as const,
      keywords: ["note", "save", "write", "memo", "record"],
      insertsToken: true,
      execute: ({ insertText }: SlashExecCtx) => insertText("Save this note: "),
    },
  ];
}

// ── Skills builder ─────────────────────────────────────────────────────────────

function buildSkillCommands(skills: StoredSkill[]): SlashCommand[] {
  return skills.map((s) => {
    const slug = slugify(s.name);
    return {
      id: `skill-${s.id}`,
      token: `/skill ${slug} `,
      label: s.name,
      hint: s.description,
      icon: "skill" as SlashIconType,
      kind: "skill" as const,
      keywords: [slug, s.category.toLowerCase(), ...s.name.toLowerCase().split(" "), "skill"],
      insertsToken: true,
      isCustomSkill: s.source !== "preset",
    };
  });
}

// ── Scoring ────────────────────────────────────────────────────────────────────

/** Returns true if all chars of needle appear in haystack in order */
function fuzzySubseq(needle: string, haystack: string): boolean {
  let hi = 0;
  for (let ni = 0; ni < needle.length; ni++) {
    while (hi < haystack.length && haystack[hi] !== needle[ni]) hi++;
    if (hi >= haystack.length) return false;
    hi++;
  }
  return true;
}

export function scoreCommand(
  cmd: SlashCommand,
  query: string,
  recentIds: string[]
): number {
  const q = query.toLowerCase();
  const token = cmd.token.toLowerCase();
  const label = cmd.label.toLowerCase();
  const tokenAfterSlash = token.startsWith("/") ? token.slice(1) : token;
  // For sub-commands like "/model gpt-4o" use only the first word slug
  const slug = tokenAfterSlash.split(" ")[0];

  let score = 0;

  // Perfect prefix on slug
  if (slug.startsWith(q)) {
    score = 100 + (10 - Math.min(10, slug.length - q.length));
  }
  // Prefix on full token-after-slash (covers "model gpt..." queries)
  else if (tokenAfterSlash.startsWith(q)) {
    score = 95 + (10 - Math.min(10, tokenAfterSlash.length - q.length));
  }
  // Prefix on label
  else if (label.startsWith(q)) {
    score = 80 + (10 - Math.min(10, label.length - q.length));
  }
  // Contiguous substring in slug
  else if (slug.includes(q)) {
    score = 60;
  }
  // Contiguous substring in label
  else if (label.includes(q)) {
    score = 50;
  }
  // Any keyword prefix match
  else if (cmd.keywords?.some((k) => k.toLowerCase().startsWith(q))) {
    score = 40;
  }
  // Any keyword substring match
  else if (cmd.keywords?.some((k) => k.toLowerCase().includes(q))) {
    score = 25;
  }
  // Fuzzy char-in-order on slug
  else if (fuzzySubseq(q, slug)) {
    score = 10;
  }

  if (score === 0) return 0;

  // Recency bonus
  if (recentIds.includes(cmd.id)) score += 15;

  // Custom skill bonus
  if (cmd.isCustomSkill) score += 5;

  return score;
}

// ── Context heuristic ──────────────────────────────────────────────────────────

type ContextHint = "email" | "calendar" | "browser" | "default";

export function detectContextHint(textBeforeSlash: string): ContextHint {
  const t = textBeforeSlash.toLowerCase();
  if (/\b(email|draft|reply|send|mail|compose)\b/.test(t)) return "email";
  if (/\b(meeting|schedule|calendar|event|appointment)\b/.test(t)) return "calendar";
  if (/\b(find|search|look up|research|browse|open)\b/.test(t)) return "browser";
  return "default";
}

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useSlashCommands(): {
  groups: SlashGroup[];
  allCommands: SlashCommand[];
  recent: string[];
  pushRecent: (id: string) => void;
} {
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const [skills, setSkills] = useState<StoredSkill[]>(() => loadEnabledSkills());

  // Refresh skills from localStorage when hook mounts (covers dynamic adds)
  useEffect(() => {
    setSkills(loadEnabledSkills());
  }, []);

  const pushRecent = useCallback((id: string) => {
    setRecent((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, RECENT_MAX);
      saveRecent(next);
      return next;
    });
  }, []);

  const groups = useMemo((): SlashGroup[] => {
    const modelCmds = buildModelCommands();
    const autonomyCmds = buildAutonomyCommands();
    const profileCmds = buildProfileCommands();
    const navCmds = buildNavCommands();
    const agentCmds = buildAgentCommands();
    const actionCmds = buildActionCommands();
    const skillCmds = buildSkillCommands(skills);

    const allCommands: SlashCommand[] = [
      ...modelCmds,
      ...autonomyCmds,
      ...profileCmds,
      ...navCmds,
      ...agentCmds,
    ];

    const commandsGroup: SlashGroup = {
      id: "commands",
      label: "Commands",
      items: allCommands,
    };

    const actionsGroup: SlashGroup = {
      id: "actions",
      label: "Actions",
      items: actionCmds,
    };

    const skillsGroup: SlashGroup | null = skillCmds.length > 0
      ? { id: "skills", label: "Skills", items: skillCmds }
      : null;

    const result: SlashGroup[] = [commandsGroup, actionsGroup];
    if (skillsGroup) result.push(skillsGroup);

    return result;
  }, [skills]);

  // Flat list of ALL commands (no recent group — just raw registry)
  const allCommands = useMemo((): SlashCommand[] => {
    return groups.flatMap((g) => g.items);
  }, [groups]);

  return { groups, allCommands, recent, pushRecent };
}
