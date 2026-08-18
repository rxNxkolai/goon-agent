/**
 * Vance v3 — Sidebar.
 * Top-to-bottom: project switcher · Vance wordmark · + New conversation ·
 * Nav (Home / Tasks / Agents / Approvals / Search) · Pinned agents (≤3) ·
 * Recent chats (≤6) · Account row.
 * Supports collapse to 56px icon rail (persisted to localStorage).
 */
import { useState, useMemo, useEffect, useRef } from "react";
import type React from "react";
import {
  IconChevronDown,
  IconHome, IconChecklist, IconUsers, IconCircleCheck, IconSearch,
  IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand,
  IconSettings, IconPlug, IconHelp, IconLogout, IconUpload, IconScan, IconBuildingStore,
  IconStar, IconShield, IconBrain, IconAdjustmentsHorizontal,
  IconTrash, IconPencil, IconCheck, IconX, IconKeyboard,
  IconBolt,
} from "@tabler/icons-react";
import { openCommandPalette, openShortcuts, toast, emitApprovalRequested } from "../../lib/uiEvents";
import { useVanceMode, type VanceUiMode } from "../../hooks/useVanceMode";
import { useChatHistory } from "../../hooks/useChatHistory";
import { useProjects } from "../../hooks/useProjects";
import { useAgents } from "../../hooks/useAgents";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals } from "../../hooks/useBridgeApprovals";
import { VMark } from "../ui/VMark";
import type { View } from "../../App";
import type { Agent } from "../../types/agents";

interface Props {
  active: View;
  onNavigate: (view: View) => void;
  userEmail?: string | null;
  isOnline: boolean;
}

// Primary nav — MODE-AWARE and as small as useful. The chat Home is the single
// universal experience (no separate "Simple" page). Approvals is CONTEXTUAL
// (rendered only when pending); Founder lives in the account popover; Search is
// an icon action.
//   Simple   → Home · Activity · Personalize · Trust · Settings
//   Dev      → Home · Work · Agents · Memory · Trust · Settings
//   Your Own → Home · Work · Agents · Memory · Trust · Settings  (Automations: TODO)
interface NavEntry { key: string; label: string; icon: React.ReactNode; isActive: boolean; onClick: () => void }

function buildNav(mode: VanceUiMode, active: View, onNavigate: (v: View) => void): NavEntry[] {
  const item = (key: string, label: string, icon: React.ReactNode, view: View, onClick?: () => void): NavEntry =>
    ({ key, label, icon, isActive: active === view, onClick: onClick ?? (() => onNavigate(view)) });

  const home       = item("home",       "Home",        <IconHome size={15} stroke={1.5} />, "home");
  const personalize = item("personalize", "Personalize", <IconAdjustmentsHorizontal size={15} stroke={1.5} />, "personalize");
  const trust      = item("trust",      "Trust",       <IconShield size={15} stroke={1.5} />, "trust");
  const settings   = item("settings",   "Settings",    <IconSettings size={15} stroke={1.5} />, "settings");
  const agents     = item("agents",     "Agents",      <IconUsers size={15} stroke={1.5} />, "agents");
  const memory     = item("memory",     "Memory",      <IconBrain size={15} stroke={1.5} />, "memory");
  const automations = item("automations", "Automations", <IconBolt size={15} stroke={1.5} />, "automations");
  const connectors = item("connectors", "Connections", <IconPlug size={15} stroke={1.5} />, "connectors");
  const importView = item("import", "Import", <IconUpload size={15} stroke={1.5} />, "import");
  const context = item("context", "Context", <IconScan size={15} stroke={1.5} />, "context");
  const marketplace = item("marketplace", "Marketplace", <IconBuildingStore size={15} stroke={1.5} />, "marketplace");

  if (mode === "simple") {
    // Agents is the product's flagship (your AI workforce), so it sits one click
    // away right under Home even in Simple mode. The fuller surfaces (Work,
    // Automations, Memory, Connections) stay tucked into Dev/Your-Own.
    const activity = item("activity", "Activity", <IconChecklist size={15} stroke={1.5} />, "tasks");
    return [home, agents, marketplace, activity, personalize, trust, settings];
  }
  // dev + your_own — fuller surface, no clutter for normal users.
  const work = item("work", "Work", <IconChecklist size={15} stroke={1.5} />, "tasks");
  return [home, work, automations, agents, marketplace, importView, connectors, context, memory, personalize, trust, settings];
}

const FOUNDER_EMAILS = new Set(["dev@example.com"]);
const COLLAPSE_KEY = "vance:sidebar-collapsed";

function isFounder(email?: string | null): boolean {
  if (!email) return false;
  if (FOUNDER_EMAILS.has(email)) return true;
  try { return localStorage.getItem("ghost:founder_mode") === "true"; } catch { return false; }
}

function hexAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function Sidebar({ active, onNavigate, userEmail, isOnline }: Props) {
  const { chats, activeChatId, selectChat, startNewChat, deleteChat, renameChat } = useChatHistory();
  const projects = useProjects();
  const { agents } = useAgents();
  // Contextual approvals: only surface the nav row when something is pending.
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();
  const pendingCount = (pending.approvals?.length ?? 0) + (bridge.approvals?.length ?? 0);
  // Chime once when new approvals appear (count grows). The Sidebar is always
  // mounted, so this is the single global source for the "approval" sound.
  const prevPendingCount = useRef(pendingCount);
  useEffect(() => {
    if (pendingCount > prevPendingCount.current) emitApprovalRequested();
    prevPendingCount.current = pendingCount;
  }, [pendingCount]);
  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
  });

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* noop */ }
  }, [collapsed]);

  const recentChats = useMemo(() => chats.slice(0, 6), [chats]);
  const pinnedAgents = useMemo(() => agents.filter((a) => a.pinned).slice(0, 3), [agents]);
  const { mode } = useVanceMode();
  const navItems = buildNav(mode, active, onNavigate);

  return (
    <>
      <aside
        className={`v-sidebar${collapsed ? " collapsed" : ""}`}
        style={{
          width: collapsed ? 48 : 220,
          minWidth: collapsed ? 48 : 220,
          background: "var(--bg-2)",
          borderRight: "0.5px solid var(--border)",
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          padding: collapsed ? "16px 4px 12px" : "16px 10px 12px",
          transition: "width 200ms ease, min-width 200ms ease",
          flexShrink: 0,
          overflow: "hidden",
          position: "relative",
          zIndex: 3,
        }}
      >
        {/* Collapse toggle — standalone, top-right of sidebar root (Fix 1).
            Expanded: top:16, right:12. Collapsed: centered on the 56px rail at top:16.
            Unified .v-icon-btn so hover/press/focus match the rest of the rail; the
            tooltip flips its label to whichever direction the toggle will move. */}
        <button
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="v-icon-btn v-focus v-tip"
          data-tip={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          style={{
            position: "absolute",
            top: 16,
            right: collapsed ? "auto" : 12,
            left: collapsed ? "50%" : "auto",
            transform: collapsed ? "translateX(-50%)" : undefined,
            zIndex: 3,
          }}
        >
          <span className="v-icon-glyph">
            {collapsed
              ? <IconLayoutSidebarLeftExpand   size={16} stroke={1.5} />
              : <IconLayoutSidebarLeftCollapse size={16} stroke={1.5} />}
          </span>
        </button>

        {/* Project switcher */}
        <div style={{ position: "relative", marginBottom: 12, marginTop: collapsed ? 28 : 0 }}>
          <button
            className="v-focus"
            onClick={() => setProjectSwitcherOpen((v) => !v)}
            aria-expanded={projectSwitcherOpen}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: collapsed ? "center" : "space-between",
              gap: 8,
              height: 40,
              padding: collapsed ? 0 : "0 10px",
              background: projectSwitcherOpen ? "var(--bg-3)" : "var(--surface)",
              border: "0.5px solid var(--border)",
              borderRadius: 9,
              color: "var(--ink)",
              fontSize: 12.5,
              cursor: "pointer",
              transition: "border-color 140ms ease, background 140ms ease",
            }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--border-2)"; e.currentTarget.style.background = "var(--bg-3)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = projectSwitcherOpen ? "var(--bg-3)" : "var(--surface)"; }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8, overflow: "hidden" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent)", flexShrink: 0 }} />
              {!collapsed && (
                <span className="v-collapsible-text" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {projects.activeProject?.name || "Personal"}
                </span>
              )}
            </span>
            {!collapsed && (
              <IconChevronDown
                size={12}
                stroke={1.5}
                style={{
                  color: "var(--ink-3)",
                  flexShrink: 0,
                  transform: projectSwitcherOpen ? "rotate(180deg)" : "rotate(0deg)",
                  transition: "transform 220ms cubic-bezier(0.16,1,0.3,1)",
                }}
              />
            )}
          </button>
          {projectSwitcherOpen && !collapsed && (
            <div className="ghost-scale-in v-glass-strong" style={{ position: "absolute", top: 46, left: 0, right: 0, borderRadius: 10, padding: 4, zIndex: 30, maxHeight: 240, overflowY: "auto" }}>
              <button
                className="v-focus"
                onClick={() => { projects.clearActiveProject(); setProjectSwitcherOpen(false); }}
                style={{ width: "100%", textAlign: "left", padding: "6px 10px", fontSize: 12, background: !projects.activeProject ? "var(--bg-3)" : "transparent", border: "none", color: "var(--ink)", borderRadius: 5, cursor: "pointer", transition: "background 120ms ease" }}
                onMouseEnter={(e) => { if (projects.activeProject) e.currentTarget.style.background = "var(--bg-2)"; }}
                onMouseLeave={(e) => { if (projects.activeProject) e.currentTarget.style.background = "transparent"; }}
              >
                Personal
              </button>
              {projects.projects.map((p) => (
                <button
                  key={p.id}
                  className="v-focus"
                  onClick={() => { projects.setActiveProject(p.id); setProjectSwitcherOpen(false); }}
                  style={{ width: "100%", textAlign: "left", padding: "6px 10px", fontSize: 12, background: projects.activeProjectId === p.id ? "var(--bg-3)" : "transparent", border: "none", color: "var(--ink)", borderRadius: 5, cursor: "pointer", transition: "background 120ms ease" }}
                  onMouseEnter={(e) => { if (projects.activeProjectId !== p.id) e.currentTarget.style.background = "var(--bg-2)"; }}
                  onMouseLeave={(e) => { if (projects.activeProjectId !== p.id) e.currentTarget.style.background = "transparent"; }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Brand lockup — V-mark (rounded-square) + Cormorant wordmark when
            expanded; just the V-mark on the collapsed rail. The mark and word
            sit on a shared optical baseline with tight tracking so the lockup
            reads as one unit. A Search icon action sits opposite when expanded. */}
        <div
          style={{
            padding: collapsed ? 0 : "0 2px",
            marginBottom: 16,
            display: "flex",
            alignItems: "center",
            justifyContent: collapsed ? "center" : "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <VMark size={24} boxed />
            {!collapsed && (
              <span className="v-collapsible-text" style={{
                fontFamily: "var(--font-display)",
                fontWeight: 300,
                fontSize: 23,
                letterSpacing: "-0.018em",
                color: "var(--ink)",
                userSelect: "none",
                lineHeight: 1,
                marginLeft: 1,
              }}>Vance</span>
            )}
          </div>
          {!collapsed && (
            <button
              className="v-icon-btn sm v-focus v-tip"
              aria-label="Search (open command palette)"
              data-tip="Search · Cmd K"
              onClick={openCommandPalette}
            >
              <span className="v-icon-glyph"><IconSearch size={15} stroke={1.5} /></span>
            </button>
          )}
        </div>

        {/* New conversation — the primary creative act of the sidebar. Unified
            .v-btn--primary (block when expanded, square chip when collapsed) so
            its lift/press/focus match every primary CTA in the app. The leading +
            glyph spins a quarter-turn on hover for a confident, alive affordance. */}
        <button
          className={`v-btn v-btn--primary v-focus${collapsed ? "" : " v-btn--block"}`}
          onClick={() => { startNewChat(); onNavigate("home"); window.dispatchEvent(new CustomEvent("ghost:new-chat")); toast("New conversation"); }}
          aria-label="New conversation"
          title={collapsed ? "New conversation" : undefined}
          onMouseEnter={(e) => { const chip = e.currentTarget.querySelector("[data-plus-chip]") as HTMLElement | null; if (chip) chip.style.transform = "rotate(90deg)"; }}
          onMouseLeave={(e) => { const chip = e.currentTarget.querySelector("[data-plus-chip]") as HTMLElement | null; if (chip) chip.style.transform = "rotate(0deg)"; }}
          style={{
            justifyContent: collapsed ? "center" : "flex-start",
            marginBottom: 14,
            ...(collapsed ? { width: 36, height: 36, padding: 0, margin: "0 auto 14px" } : null),
          }}
        >
          <span
            data-plus-chip
            aria-hidden
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 16,
              lineHeight: 1,
              flexShrink: 0,
              transition: "transform 220ms cubic-bezier(0.16,1,0.3,1)",
            }}
          >
            +
          </span>
          {!collapsed && <span className="v-collapsible-text">New conversation</span>}
        </button>

        {/* Nav items — calm primary set; Approvals appears only when pending. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 1, marginBottom: 14 }}>
          {navItems.map((item) => (
            <NavItem
              key={item.key}
              navKey={item.key}
              active={item.isActive}
              label={item.label}
              icon={item.icon}
              collapsed={collapsed}
              onClick={item.onClick}
            />
          ))}
          {(pendingCount > 0 || active === "approvals") && (
            <NavItem
              navKey="approvals"
              active={active === "approvals"}
              label="Approvals"
              icon={<IconCircleCheck size={15} stroke={1.5} />}
              collapsed={collapsed}
              badge={pendingCount > 0 ? pendingCount : undefined}
              onClick={() => onNavigate("approvals")}
            />
          )}
        </div>

        {/* Scrollable middle (Pinned + Recent) */}
        <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", display: "flex", flexDirection: "column", gap: 14, minHeight: 0 }}>
          {pinnedAgents.length > 0 && !collapsed && (
            <div className="v-pinned-section">
              <PinnedSection agents={pinnedAgents} collapsed={collapsed} onOpenAgents={() => onNavigate("agents")} />
            </div>
          )}

          {recentChats.length > 0 && !collapsed && (
            <div className="v-recent-section v-collapsible-row">
              <div className="v-nav-section">Recent</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                {recentChats.map((c) => (
                  <RecentChatRow
                    key={c.id}
                    label={c.title || "Untitled"}
                    active={activeChatId === c.id && active === "home"}
                    onOpen={() => { selectChat(c.id); onNavigate("home"); }}
                    onDelete={() => deleteChat(c.id)}
                    onRename={(title) => renameChat(c.id, title)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Shortcuts affordance — a quiet footer hint that opens the keyboard
            cheatsheet. Expanded: a labelled row with a "?" keycap. Collapsed: an
            icon-only .v-tip button. Both call openShortcuts() (also bound to "?"). */}
        <ShortcutsHint collapsed={collapsed} />

        {/* Account row */}
        <AccountRow userEmail={userEmail} isOnline={isOnline} collapsed={collapsed} onNavigate={onNavigate} />
      </aside>
    </>
  );
}

function ShortcutsHint({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return (
      <button
        className="v-icon-btn v-focus v-tip"
        aria-label="Keyboard shortcuts"
        data-tip="Shortcuts · ?"
        onClick={openShortcuts}
        style={{ margin: "8px auto 0" }}
      >
        <span className="v-icon-glyph"><IconKeyboard size={16} stroke={1.5} /></span>
      </button>
    );
  }
  return (
    <button
      className="v-focus"
      aria-label="Keyboard shortcuts"
      onClick={openShortcuts}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        width: "100%",
        marginTop: 8,
        padding: "6px 8px",
        background: "transparent",
        border: "none",
        borderRadius: 8,
        color: "var(--ink-3)",
        cursor: "pointer",
        textAlign: "left",
        transition: "background 140ms ease, color 140ms ease",
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-3)"; e.currentTarget.style.color = "var(--ink-2)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--ink-3)"; }}
    >
      <IconKeyboard size={14} stroke={1.5} style={{ flexShrink: 0 }} />
      <span className="v-collapsible-text" style={{ flex: 1, fontSize: 11.5 }}>Shortcuts</span>
      <span className="v-kbd" aria-hidden>?</span>
    </button>
  );
}

function NavItem({ active, label, icon, collapsed, onClick, badge, navKey }: {
  active: boolean;
  label: string;
  icon?: React.ReactNode;
  collapsed: boolean;
  onClick: () => void;
  badge?: number;
  navKey?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`v-nav-item${active ? " active" : ""}`}
      data-nav={navKey}
      title={collapsed ? label : undefined}
      style={{
        // NB: no `background` here — the `.v-nav-item` / `.v-nav-item.active`
        // class drives the resting + active fill (and its left ink marker). An
        // inline background would override the class and flatten the active row.
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        height: 34,
        padding: collapsed ? 0 : "0 10px",
        justifyContent: collapsed ? "center" : "flex-start",
        border: "none",
        color: active ? "var(--ink)" : "var(--ink-2)",
        fontSize: 13,
        fontWeight: active ? 500 : 400,
        letterSpacing: active ? "-0.003em" : undefined,
        textAlign: "left",
        cursor: "pointer",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
      aria-current={active ? "page" : undefined}
    >
      {icon && <span className="v-nav-icon" style={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}>{icon}</span>}
      {!collapsed && <span className="v-collapsible-text" style={{ overflow: "hidden", textOverflow: "ellipsis", flex: 1 }}>{label}</span>}
      {!collapsed && badge !== undefined && <span className="v-count-dot">{badge > 99 ? "99+" : badge}</span>}
    </button>
  );
}

function RecentChatRow({ label, active, onOpen, onDelete, onRename }: {
  label: string;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onRename: (title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const [confirmDel, setConfirmDel] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (editing) { setDraft(label); inputRef.current?.focus(); inputRef.current?.select(); } }, [editing, label]);

  const commit = () => { const t = draft.trim(); if (t && t !== label) { onRename(t); toast("Conversation renamed"); } setEditing(false); };

  if (editing) {
    return (
      <div className="v-chat-row" style={{ paddingRight: 4 }}>
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }}
          onBlur={commit}
          aria-label="Rename conversation"
          style={{
            flex: 1, minWidth: 0, background: "var(--surface)", border: "0.5px solid var(--border-2)",
            borderRadius: 6, padding: "3px 7px", fontSize: 12, color: "var(--ink)", outline: "none",
            fontFamily: "var(--font-ui)",
          }}
        />
        <button className="v-icon-btn sm v-focus v-tip" aria-label="Save name" data-tip="Save" onMouseDown={(e) => { e.preventDefault(); commit(); }}>
          <IconCheck size={14} stroke={1.5} />
        </button>
      </div>
    );
  }

  return (
    <div className={`v-chat-row${active ? " active" : ""}`}>
      <button
        onClick={onOpen}
        title={label}
        style={{
          flex: 1, minWidth: 0, background: "transparent", border: "none", color: "inherit",
          textAlign: "left", cursor: "pointer", fontSize: 12, whiteSpace: "nowrap",
          overflow: "hidden", textOverflow: "ellipsis", padding: 0, fontFamily: "var(--font-ui)",
        }}
      >
        {label}
      </button>
      <span className="v-chat-actions">
        {confirmDel ? (
          <>
            <button className="v-icon-btn sm v-focus v-tip" aria-label="Confirm delete" data-tip="Confirm"
              onClick={(e) => { e.stopPropagation(); onDelete(); toast("Conversation deleted"); }}
              style={{ color: "var(--error)" }}>
              <IconTrash size={14} stroke={1.5} />
            </button>
            <button className="v-icon-btn sm v-focus v-tip" aria-label="Cancel delete" data-tip="Cancel"
              onClick={(e) => { e.stopPropagation(); setConfirmDel(false); }}>
              <IconX size={14} stroke={1.5} />
            </button>
          </>
        ) : (
          <>
            <button className="v-icon-btn sm v-focus v-tip" aria-label="Rename conversation" data-tip="Rename"
              onClick={(e) => { e.stopPropagation(); setEditing(true); }}>
              <IconPencil size={14} stroke={1.5} />
            </button>
            <button className="v-icon-btn sm v-focus v-tip" aria-label="Delete conversation" data-tip="Delete"
              onClick={(e) => { e.stopPropagation(); setConfirmDel(true); }}>
              <IconTrash size={14} stroke={1.5} />
            </button>
          </>
        )}
      </span>
    </div>
  );
}

function PinnedSection({ agents, collapsed, onOpenAgents }: { agents: Agent[]; collapsed: boolean; onOpenAgents: () => void }) {
  return (
    <div>
      {!collapsed && (
        <div className="v-nav-section v-collapsible-text">Pinned</div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
        {agents.map((a) => {
          const dotColor =
            a.status === "working"          ? "var(--success)"  :
            a.status === "waiting_approval" ? "var(--approval)" :
            a.status === "error"            ? "var(--error)"    :
            a.status === "paused"           ? "var(--ink-4)"    :
                                              "var(--ink-3)";
          return (
            <button
              key={a.id}
              onClick={onOpenAgents}
              title={collapsed ? a.name : undefined}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                height: 28,
                padding: collapsed ? 0 : "0 6px 0 10px",
                justifyContent: collapsed ? "center" : "flex-start",
                background: "transparent",
                border: "none",
                borderRadius: 6,
                cursor: "pointer",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-3)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
            >
              <span style={{
                width: 20,
                height: 20,
                borderRadius: "50%",
                background: hexAlpha(a.accent_hex, 0.15),
                color: a.accent_hex,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
                fontWeight: 500,
                flexShrink: 0,
              }}>
                {(a.name[0] || "?").toUpperCase()}
              </span>
              {!collapsed && (
                <>
                  <span className="v-collapsible-text" style={{ fontSize: 12, color: "var(--ink-2)", flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{a.name}</span>
                  <span
                    className={a.status === "working" || a.status === "waiting_approval" ? "ghost-pulse" : undefined}
                    style={{ width: 6, height: 6, borderRadius: "50%", background: dotColor, flexShrink: 0, animation: a.status === "working" || a.status === "waiting_approval" ? "ghostPulse 2s ease-in-out infinite" : undefined }}
                  />
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AccountRow({ userEmail, isOnline, collapsed, onNavigate }: {
  userEmail?: string | null;
  isOnline: boolean;
  collapsed: boolean;
  onNavigate: (v: View) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const handleSignOut = async () => {
    setOpen(false);
    try {
      const { supabase } = await import("../../supabase");
      await supabase.auth.signOut();
      window.location.reload();
    } catch { /* noop */ }
  };

  return (
    <div ref={wrapRef} className="v-account-row" style={{ position: "relative", marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--border)" }}>
      {open && (
        <div
          className="ghost-scale-in v-glass-strong"
          style={{
            position: "absolute",
            bottom: 60,
            left: 2,
            width: 200,
            borderRadius: 12,
            padding: "8px 0",
            zIndex: 100,
          }}
        >
          <div style={{ padding: "8px 14px", borderBottom: "0.5px solid var(--border)" }}>
            <div style={{ fontSize: 12, fontWeight: 500, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {userEmail || "Account"}
            </div>
            <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>Beta access</div>
          </div>
          <PopoverItem icon={<IconUsers    size={14} stroke={1.5} />} label="Agents"      onClick={() => { setOpen(false); onNavigate("agents"); }} />
          <PopoverItem icon={<IconSettings size={14} stroke={1.5} />} label="Settings"    onClick={() => { setOpen(false); onNavigate("settings"); }} />
          <PopoverItem icon={<IconPlug     size={14} stroke={1.5} />} label="Connections" onClick={() => { setOpen(false); onNavigate("connectors"); window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "connectors" } })); }} />
          {isFounder(userEmail) && (
            <PopoverItem icon={<IconStar   size={14} stroke={1.5} />} label="Founder"     onClick={() => { setOpen(false); onNavigate("founder"); }} />
          )}
          <PopoverItem icon={<IconHelp     size={14} stroke={1.5} />} label="Get help"    onClick={() => { setOpen(false); window.open("https://vance.app/help", "_blank"); }} />
          <div style={{ borderTop: "0.5px solid var(--border)", margin: "4px 0" }} />
          <PopoverItem icon={<IconLogout   size={14} stroke={1.5} />} label="Sign out" danger onClick={handleSignOut} />
        </div>
      )}
      <button
        className={`v-focus${collapsed ? " v-tip" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip={collapsed ? userEmail || "Account" : undefined}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 9,
          padding: collapsed ? "8px 4px" : "7px 8px",
          justifyContent: collapsed ? "center" : "flex-start",
          borderRadius: 9,
          cursor: "pointer",
          width: "100%",
          background: open ? "var(--bg-3)" : "transparent",
          border: "none",
          textAlign: "left",
          transition: "background 140ms ease",
        }}
        onMouseEnter={(e) => { if (!open) e.currentTarget.style.background = "var(--bg-3)"; }}
        onMouseLeave={(e) => { if (!open) e.currentTarget.style.background = "transparent"; }}
      >
        {/* Avatar with a presence dot anchored to its lower-right. The dot is the
            single source of online/offline truth — green when reachable, grey
            when offline. Ochre is reserved for approval/trust, never status. */}
        <div style={{ position: "relative", flexShrink: 0 }}>
          <div style={{
            width: 26,
            height: 26,
            borderRadius: "50%",
            background: "color-mix(in srgb, var(--ink) 9%, transparent)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 11.5,
            fontWeight: 600,
            color: "var(--ink)",
          }}>
            {(userEmail || "U")[0]?.toUpperCase()}
          </div>
          <span
            aria-hidden
            style={{
              position: "absolute",
              right: -1,
              bottom: -1,
              width: 9,
              height: 9,
              borderRadius: "50%",
              background: isOnline ? "var(--success)" : "var(--ink-4)",
              boxShadow: "0 0 0 2px var(--bg-2)",
            }}
          />
        </div>
        {!collapsed && (
          <div className="v-collapsible-text v-account-text" style={{ flex: 1, minWidth: 0 }}>
            <p style={{ fontSize: 12, fontWeight: 500, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", margin: 0 }}>
              {userEmail || "Account"}
            </p>
            <p style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.06em", color: isOnline ? "var(--success)" : "var(--ink-3)", lineHeight: 1.4, margin: "1px 0 0" }}>
              {isOnline ? "Online" : "Offline"}
            </p>
          </div>
        )}
      </button>
    </div>
  );
}

function PopoverItem({ icon, label, onClick, danger }: { icon?: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      className="v-focus"
      onClick={onClick}
      role="menuitem"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        width: "100%",
        padding: "8px 14px",
        background: "transparent",
        border: "none",
        textAlign: "left",
        fontSize: 13,
        color: danger ? "var(--error)" : "var(--ink)",
        cursor: "pointer",
        transition: "background 120ms ease",
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = danger ? "color-mix(in srgb, var(--error) 8%, transparent)" : "var(--bg-2)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
    >
      {icon && <span style={{ display: "inline-flex", color: danger ? "var(--error)" : "var(--ink-3)" }}>{icon}</span>}
      <span>{label}</span>
    </button>
  );
}
