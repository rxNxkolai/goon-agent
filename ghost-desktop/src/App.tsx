/**
 * Vance v3 — Root.
 * Gates AuthScreen vs AppShell + view router.
 */
import React, { useState, useEffect, useRef } from "react";
import { useAuth } from "./hooks/useAuth";
import { useSessions } from "./hooks/useSessions";
import { useBackendStatus } from "./lib/backendStatus";
import { useAgents } from "./hooks/useAgents";
import { useSoundEffects } from "./hooks/useSoundEffects";
import { templateToAgent, DEFAULT_SPENDING_POLICY, type AgentTemplate, type AgentRole } from "./types/agents";
import { AppShell } from "./components/shell/AppShell";
import { AuthScreen } from "./components/views/AuthScreen";
import { EngineHome } from "./components/views/EngineHome";
import { TasksView } from "./components/views/TasksView";
import { AgentsView } from "./components/views/AgentsView";
import { ApprovalCenterView } from "./components/views/ApprovalCenterView";
import { SettingsView } from "./components/views/SettingsView";
import { FounderDashboardView } from "./components/views/FounderDashboardView";
import { TrustCenterView } from "./components/views/TrustCenterView";
import { SimpleModeView } from "./components/views/SimpleModeView";
import { MemoryInboxView } from "./components/views/MemoryInboxView";
import { PersonalizeView } from "./components/views/PersonalizeView";
import { AutomationsView } from "./components/views/AutomationsView";
import { ConnectorsView } from "./components/views/ConnectorsView";
import { ImportView } from "./components/views/ImportView";
import { ContextScanView } from "./components/views/ContextScanView";
import { MarketplaceView } from "./components/views/MarketplaceView";
import { firstWinShouldShow } from "./components/onboarding/FirstWin";
import { WorkforceOnboarding } from "./components/onboarding/WorkforceOnboarding";
import { LaunchScreen } from "./components/launch/LaunchScreen";
import { SearchModal } from "./components/search/SearchModal";
import { ToastHost } from "./components/command/ToastHost";
import { CommandPalette } from "./components/command/CommandPalette";
import { ShortcutsCheatsheet } from "./components/command/ShortcutsCheatsheet";
import { openCommandPalette, openShortcuts } from "./lib/uiEvents";

// Dev-only admin panel. Tree-shaken out of production builds when
// VITE_DEV_MODE is not "true" — the `null` branch removes the lazy import entirely.
const DevAdminPanel = import.meta.env.VITE_DEV_MODE === "true"
  ? React.lazy(() => import("./components/dev/DevAdminPanel"))
  : null;

export type View =
  | "home"
  | "simple"
  | "tasks"
  | "agents"
  | "approvals"
  | "trust"
  | "memory"
  | "personalize"
  | "automations"
  | "connectors"
  | "import"
  | "marketplace"
  | "context"
  | "settings"
  | "founder";

const FOUNDER_EMAILS = new Set(["dev@example.com"]);

function isFounder(email?: string | null): boolean {
  if (!email) return false;
  if (FOUNDER_EMAILS.has(email)) return true;
  try { return localStorage.getItem("ghost:founder_mode") === "true"; } catch { return false; }
}

// Vance v3 — named personas seeded once if they don't already exist by name (Layer 3E).
const VANCE_PERSONAS: Array<{ name: string; role: AgentRole; description: string; avatar_glyph: string; accent_hex: string; tools_allowed: AgentTemplate["tools_allowed"] }> = [
  { name: "Iris",     role: "inbox",    description: "Manages your inbox, calendar, and communications. Drafts replies and keeps you organized.", avatar_glyph: "I", accent_hex: "#C8923A", tools_allowed: ["email", "calendar", "research"] },
  { name: "Atlas",    role: "research", description: "Searches the web, synthesizes sources, and delivers clean briefs with citations.",            avatar_glyph: "A", accent_hex: "#5D7A99", tools_allowed: ["research", "browser", "notes"] },
  { name: "Rex",      role: "operator", description: "Controls your desktop, opens apps, manages files, and runs local workflows.",                 avatar_glyph: "R", accent_hex: "#4A6E50", tools_allowed: ["files", "computer", "screen"] },
  { name: "Echo",     role: "writer",   description: "Drafts emails, posts, and messages in your voice.",                                            avatar_glyph: "E", accent_hex: "#7C6B9A", tools_allowed: ["email", "notes", "research"] },
  { name: "Mira",     role: "calendar", description: "Captures notes, summarizes meetings, and logs action items.",                                  avatar_glyph: "M", accent_hex: "#993C1D", tools_allowed: ["calendar", "notes", "research"] },
];

const PERSONA_NAMES = new Set(["iris", "atlas", "rex", "echo", "mira"]);
const RENAMED_PERSONAS: Array<{ from: string; to: string; avatar: string; accent: string }> = [
  { from: "veronica", to: "Iris", avatar: "I", accent: "#C8923A" },
];
const SYSTEM_LABEL_NAMES = new Set([
  "browser agent", "calendar agent", "inbox agent", "operator agent",
  "research agent", "support agent", "coding agent", "shopping scout",
  "writer agent", "bug reporter",
]);

function useSeedVancePersonas() {
  const { agents, create, remove, update } = useAgents();
  const didRunRef = (typeof window !== "undefined") ? (window as unknown as { __vanceSeedDone?: boolean }) : null;
  useEffect(() => {
    // Run dedup + seed pass once per session.
    if (didRunRef && didRunRef.__vanceSeedDone) return;
    if (agents.length === 0 && !VANCE_PERSONAS.length) return;

    // Pass 0 — rename legacy persona names (e.g. Veronica → Iris).
    for (const r of RENAMED_PERSONAS) {
      for (const a of agents) {
        if (a.name.toLowerCase() === r.from) {
          update(a.id, { name: r.to, avatar_glyph: r.avatar, accent_hex: r.accent });
        }
      }
    }

    // Pass 1 — strip system-label agents not in the persona set and not user-created.
    for (const a of agents) {
      const lower = a.name.toLowerCase();
      if (PERSONA_NAMES.has(lower)) continue; // keep persona
      const userCreated = a.is_template === false && a.is_preset !== true;
      if (userCreated) continue; // keep user-built agents
      if (SYSTEM_LABEL_NAMES.has(lower)) remove(a.id);
    }

    // Pass 2 — for each persona: dedup (keep oldest by created_at), or seed if missing.
    for (const p of VANCE_PERSONAS) {
      const matches = agents
        .filter((a) => a.name.toLowerCase() === p.name.toLowerCase())
        .sort((x, y) => (x.created_at ?? "").localeCompare(y.created_at ?? ""));
      if (matches.length > 1) {
        for (let i = 1; i < matches.length; i++) remove(matches[i].id);
        continue;
      }
      if (matches.length === 1) continue;
      const tpl: AgentTemplate = {
        name: p.name,
        role: p.role,
        description: p.description,
        avatar_glyph: p.avatar_glyph,
        accent_hex: p.accent_hex,
        enabled: true,
        tools_allowed: p.tools_allowed,
        permissions: {
          can_read_email: p.role === "inbox" || p.role === "writer",
          can_send_email: false,
          can_open_apps: p.role === "operator",
          can_browse_web: true,
          can_read_files: p.role === "operator",
          can_write_files: p.role === "operator",
          can_delete_files: false,
          can_take_screenshots: p.role === "operator",
        },
        memory_scope: "shared",
        model_preference: "balanced",
        autonomy_level: "AUTO_SAFE",
        spending_policy: DEFAULT_SPENDING_POLICY,
        is_template: false,
      };
      create(templateToAgent(tpl, { preset: false }));
    }

    if (didRunRef) didRunRef.__vanceSeedDone = true;
    // run only once — guarded by window-level flag so React StrictMode + re-renders don't repeat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents.length]);
}

export function App() {
  const auth = useAuth();
  const { online } = useSessions(15_000);
  // The shared circuit breaker is the authoritative connectivity signal: it
  // flips back to "online" the instant a probe (or the reconnect bar's "Retry
  // now") succeeds, so the sidebar status recovers immediately instead of
  // waiting out useSessions' backed-off poll after an outage.
  const backendConn = useBackendStatus();
  useSeedVancePersonas();
  useSoundEffects(); // wire task-completed / approval-requested events to chimes
  const [view, setView] = useState<View>(() => {
    try { return (localStorage.getItem("ghost:last_view") as View) || "home"; } catch { return "home"; }
  });
  const [showOnboarding, setShowOnboarding] = useState(() => firstWinShouldShow());
  // "g then h" chord state for the global keyboard nav (brief Phase 4).
  const gChordAtRef = useRef(0);

  // Persist last view
  useEffect(() => {
    try { localStorage.setItem("ghost:last_view", view); } catch { /* noop */ }
  }, [view]);

  // Listen for global navigation events from hooks
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ view?: string }>).detail;
      const raw = detail?.view;
      if (!raw) return;
      const map: Record<string, View> = {
        workspace: "home",
        home: "home",
        tasks: "tasks",
        activity: "tasks",
        automations: "automations",
        agents: "agents",
        studio: "agents",
        forge: "agents",
        approvals: "approvals",
        trust: "trust",
        "trust-center": "trust",
        memory: "memory",
        "memory-inbox": "memory",
        skills: "agents",
        settings: "settings",
        models: "settings",
        connections: "connectors",
        connectors: "connectors",
        import: "import",
        marketplace: "marketplace",
        context: "context",
        personalization: "personalize",
        personalize: "personalize",
        autonomy: "settings",
        account: "settings",
        accounts: "settings",
        founder: "founder",
      };
      const next = map[raw];
      if (next) setView(next);
    };
    window.addEventListener("ghost:navigate", handler);
    return () => window.removeEventListener("ghost:navigate", handler);
  }, []);

  // Global keyboard hooks: Cmd/Ctrl+K opens the command palette anywhere;
  // "?" opens the shortcuts cheatsheet, but only when the user is NOT typing
  // (input/textarea/contenteditable). Escape stays owned by each overlay.
  // Brief Phase 4 nav: "n" starts a new session, "g" then "h" goes home.
  useEffect(() => {
    const isTyping = (el: EventTarget | null): boolean => {
      const node = el as HTMLElement | null;
      if (!node) return false;
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      return node.isContentEditable === true;
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      // "?" is Shift+/ on most layouts — only when not typing into a field.
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)) {
        e.preventDefault();
        openShortcuts();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented || isTyping(e.target)) return;
      const now = Date.now();
      if (e.key === "g") {
        gChordAtRef.current = now;
        return;
      }
      if (e.key === "h" && now - gChordAtRef.current < 700) {
        gChordAtRef.current = 0;
        e.preventDefault();
        setView("home");
        try { window.dispatchEvent(new CustomEvent("vance:go-home")); } catch { /* no-op */ }
        return;
      }
      gChordAtRef.current = 0; // any other key breaks the g chord
      if (e.key === "n") {
        e.preventDefault();
        setView("home");
        try {
          window.dispatchEvent(new CustomEvent("ghost:new-chat"));
          window.dispatchEvent(new CustomEvent("vance:new-session"));
        } catch { /* no-op */ }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Snap to home if user lands on founder without permission
  useEffect(() => {
    if (view === "founder" && !isFounder(auth.session?.user?.email)) setView("home");
  }, [view, auth.session?.user?.email]);

  // Phase 1 — Launch. Hold the calm branded screen until the first Supabase
  // session check resolves, so users with a valid session never see AuthScreen
  // flash on startup.
  if (auth.loading) {
    return <LaunchScreen />;
  }

  // Phase 2 — Auth. No session: editorial sign-in (Google OAuth + magic link).
  if (!auth.session) {
    return (
      <>
        <AuthScreen />
        {DevAdminPanel && (
          <React.Suspense fallback={null}>
            <DevAdminPanel />
          </React.Suspense>
        )}
      </>
    );
  }

  const userEmail = auth.session.user?.email ?? null;
  const showRightRail = view === "home";

  return (
    <AppShell
      active={view}
      onNavigate={setView}
      userEmail={userEmail}
      isOnline={online || backendConn === "online"}
      showRightRail={showRightRail}
    >
      {view === "home" && <EngineHome session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "simple" && <SimpleModeView />}
      {view === "tasks" && <TasksView />}
      {view === "agents" && <AgentsView />}
      {view === "approvals" && <ApprovalCenterView />}
      {view === "trust" && <TrustCenterView />}
      {view === "memory" && <MemoryInboxView />}
      {view === "personalize" && <PersonalizeView session={auth.session} />}
      {view === "automations" && <AutomationsView />}
      {view === "connectors" && <ConnectorsView session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "import" && <ImportView session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "marketplace" && <MarketplaceView session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "context" && <ContextScanView session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "settings" && <SettingsView session={auth.session} getAuthHeaders={auth.getAuthHeaders} />}
      {view === "founder" && <FounderDashboardView />}
      <SearchModal onNavigate={setView} />
      <CommandPalette onNavigate={setView} />
      <ShortcutsCheatsheet />
      <ToastHost />
      {/* Phase 3 — Onboarding. Premium "commission your workforce" setup.
          Respects the existing vance:onboarding:done flag (firstWinShouldShow). */}
      {showOnboarding && <WorkforceOnboarding onDismiss={() => setShowOnboarding(false)} />}
      {DevAdminPanel && (
        <React.Suspense fallback={null}>
          <DevAdminPanel />
        </React.Suspense>
      )}
    </AppShell>
  );
}
