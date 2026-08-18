/**
 * Vance v3 — Agents view. Team / Templates / Activity.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconPin, IconPinned, IconDotsVertical, IconTrash, IconArrowRight } from "@tabler/icons-react";
import { useAgents } from "../../hooks/useAgents";
import { ScrollArea } from "../ui/ScrollArea";
import { TabBar } from "../ui/TabBar";
import { useActivityFeed } from "../../hooks/useActivityFeed";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals } from "../../hooks/useBridgeApprovals";
import { useActiveTasks } from "../../hooks/useActiveTasks";
import { AGENT_TEMPLATES, templateToAgent, roleToAvatarType, type Agent, type AgentTemplate, type AvatarType, toolFamilyLabel, roleLabel } from "../../types/agents";
import { AgentDetailDrawer } from "./AgentDetailDrawer";
import { toast } from "../../lib/uiEvents";
import { AgentTheater } from "../theater/AgentTheater";
import { ModeToggle, type Surface } from "../theater/ModeToggle";
import { TeamsPanel } from "../agents/TeamsPanel";
import { AgentAvatar, AVATAR_TYPES } from "../agents/AgentAvatar";
import { AgentDesigner } from "../agents/AgentDesigner";
import { ToolsPanel } from "../agents/ToolsPanel";
import { LimitHint } from "../ui/LimitHint";

const STORAGE_SURFACE = "ghost.theater.surface";

// Top-level section: the existing Agents roster, the Workforce (Teams), or the
// Forge (Tools). "agents" keeps the existing Team/Roles/Templates/Activity tabs
// and all their behavior unchanged.
type Section = "agents" | "teams" | "tools";

// Human-readable status word + tone for the roster dot. Meaning lives in the
// word; the dot only echoes it. No fake data — derived from agent.status.
function statusMeaning(a: Agent): { word: string; tone: "working" | "waiting" | "idle" | "paused" | "error" } {
  if (a.enabled === false) return { word: "Paused", tone: "paused" };
  switch (a.status) {
    case "working":          return { word: "Working", tone: "working" };
    case "waiting_approval": return { word: "Waiting on you", tone: "waiting" };
    case "error":            return { word: "Needs attention", tone: "error" };
    case "paused":           return { word: "Paused", tone: "paused" };
    default:                 return { word: "Ready", tone: "idle" };
  }
}

type Tab = "team" | "roles" | "templates" | "activity";

// Vance doctrine — risk tier inferred from autonomy + tool set. No fake data.
function riskTier(a: Agent): "low" | "medium" | "high" {
  const hasComputer = a.tools_allowed.some((t) => t === "computer" || t === "files" || t === "screen");
  const auto = a.autonomy_level;
  if (auto === "AUTO_MEDIUM" && hasComputer) return "high";
  if (auto === "AUTO_MEDIUM") return "medium";
  if (auto === "AUTO_SAFE" && hasComputer) return "medium";
  return "low";
}

// Bento column-span rhythm over a 6-col grid. The lead agent gets a wide+tall
// feature cell (4×2); the next two stack beside it (2×1 each); the remainder
// flows as 3-wide pairs. A lone trailing card stretches to the full 6 cols so
// the grid never ends on an orphaned half-row.
function agentSpan(i: number, total: number): { cols: number; rows: number } {
  // Asymmetric bento on a 6-col grid where every row sums to 6, so the
  // roster never strands a card beside an empty column:
  //   row 1 = lead (4) + second (2), then pairs of 3 + 3.
  if (i === 0) return { cols: 4, rows: 1 };
  if (i === 1) return { cols: 2, rows: 1 };
  // From index 2 onward: pairs of 3-wide cards. If a card is the last one and
  // would sit alone at the start of a pair, let it span the full width.
  const isLast = i === total - 1;
  const startsPair = (i - 2) % 2 === 0;
  if (isLast && startsPair) return { cols: 6, rows: 1 };
  return { cols: 3, rows: 1 };
}

function approvalLabel(a: Agent): string {
  switch (a.autonomy_level) {
    case "ASK_ALWAYS":  return "strict";
    case "AUTO_SAFE":   return "scoped";
    case "AUTO_MEDIUM": return "full · capped";
  }
}

function budgetLabel(a: Agent): string {
  const per = a.spending_policy?.per_task_limit_usd ?? 0;
  if (!a.spending_policy?.can_spend_money) return "$0 · drafts only";
  if (per <= 0) return "—";
  return `$${per.toFixed(2)} / task`;
}

export function AgentsView() {
  const agentsHook = useAgents();
  const { agents, defaultAgentId } = agentsHook;
  const [tab, setTab] = useState<Tab>("team");
  // Top-level section. Defaults to the existing Agents roster.
  const [section, setSection] = useState<Section>("agents");
  // Agent Theater — a full-bleed mode entered from a toggle (not a 5th tab).
  // The list surface keeps the existing Team/Roles/Templates/Activity tabs.
  const [surface, setSurface] = useState<Surface>(() => {
    try {
      return (localStorage.getItem(STORAGE_SURFACE) as Surface) ?? "list";
    } catch {
      return "list";
    }
  });
  const switchSurface = (next: Surface) => {
    setSurface(next);
    try {
      localStorage.setItem(STORAGE_SURFACE, next);
    } catch {
      /* noop */
    }
  };
  // Theater drill-in "Open in Team" deep-link returns to the list + Team tab.
  useEffect(() => {
    const onGotoTeam = () => {
      switchSurface("list");
      setTab("team");
    };
    window.addEventListener("ghost:theater:goto-team", onGotoTeam);
    return () => window.removeEventListener("ghost:theater:goto-team", onGotoTeam);
  }, []);

  // Sprint 6 §10 — modal/menu state lifted to the view.
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [removingAgent, setRemovingAgent] = useState<Agent | null>(null);
  const [openMenuAgentId, setOpenMenuAgentId] = useState<string | null>(null);
  // UI revamp — agent drill-in drawer. Holds the id of the opened agent so it
  // tracks the live record (name/status edits reflect without re-opening).
  const [drawerAgentId, setDrawerAgentId] = useState<string | null>(null);
  const [designing, setDesigning] = useState(false);
  const drawerAgent = drawerAgentId ? agents.find((a) => a.id === drawerAgentId) ?? null : null;

  const activeCount = agents.filter((a) => a.enabled !== false).length;
  const idleCount = agents.length - activeCount;
  const installedRoles = useMemo(() => new Set(agents.map((a) => a.role)), [agents]);

  const handleAdd = (t: AgentTemplate) => {
    agentsHook.create(templateToAgent(t));
    setTab("team");
    toast(`${t.name} added to your team`, { type: "success" });
  };

  const handleNewBlank = () => {
    const blank = templateToAgent({
      ...AGENT_TEMPLATES[0],
      name: "New Agent",
      role: "custom",
      description: "Tell this agent what to do.",
      is_template: false,
    });
    agentsHook.create(blank);
    toast("New agent created", { type: "success" });
  };

  return (
    <div style={{ position: "relative", height: "100%", display: "flex", flexDirection: "column" }}>
      {/* Mode toggle floats top-right, peer to the tabs. Available in both surfaces. */}
      {/* Theater is the live agent visualization (watch the team work with motion).
          It runs more model calls, so we flag the heavier cost when it is on. */}
      <div style={{ position: "absolute", top: 18, right: 24, zIndex: 20, display: "flex", alignItems: "center", gap: 10 }}>
        {surface === "theater" && (
          <LimitHint
            intensity="heavy"
            reason="Watching agents work with live visualization keeps the team and the view updating, which means more model calls and uses your rate limit and budget faster."
          />
        )}
        <ModeToggle value={surface} onChange={switchSurface} />
      </div>

      {surface === "theater" ? (
        <AgentTheater />
      ) : (
    <ScrollArea contentStyle={{ padding: "32px 40px" }}>
      {/* Roster bento collapses gracefully: below 880px every tile spans full width. */}
      <style>{`
        @media (max-width: 880px) { .agents-roster > .agent-tile { grid-column: span 6 !important; grid-row: span 1 !important; } }
      `}</style>
      <div style={{ maxWidth: "var(--content-wide)", margin: "0 auto" }}>
        <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 24, gap: 16 }}>
          <div>
            <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 36, lineHeight: 1.04, letterSpacing: "-0.01em", color: "var(--ink)", margin: 0 }}>Your team.</h1>
            <p className="v-eyebrow" style={{ margin: "8px 0 0", display: "flex", gap: 14, alignItems: "center" }}>
              <span>{agents.length} agents</span>
              <span aria-hidden style={{ width: 5, height: 5, borderRadius: 999, background: "var(--success)", display: "inline-block" }} />
              <span>{activeCount} active</span>
              {idleCount > 0 && <span style={{ color: "var(--ink-4)" }}>{idleCount} idle</span>}
            </p>
          </div>
          {section === "agents" && (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="v-btn v-btn--ghost v-focus"
                onClick={() => {
                  // Open the real Import surface. App.tsx maps "import" ->
                  // ImportView via its ghost:navigate handler.
                  try {
                    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "import" } }));
                  } catch { /* no-op */ }
                }}
              >
                Import skills
              </button>
              <button onClick={handleNewBlank} className="v-btn v-btn--primary v-focus">
                Build agent
                <span className="v-btn-icon"><IconArrowRight size={15} stroke={1.6} /></span>
              </button>
            </div>
          )}
        </header>

        {/* Top-level section strip: Agents (roster) | Teams (workforce) | Tools (forge). */}
        <TabBar
          tabs={[
            { id: "agents", label: "Agents" },
            { id: "teams",  label: "Teams" },
            { id: "tools",  label: "Tools" },
          ]}
          activeTab={section}
          onTabChange={(id) => setSection(id as Section)}
        />

        {section === "teams" && (
          <div key="teams" className="vance-tab-content"><TeamsPanel /></div>
        )}

        {section === "tools" && (
          <div key="tools" className="vance-tab-content"><ToolsPanel /></div>
        )}

        {section === "agents" && (
        <>
        {/* The existing Agents roster keeps its own Team/Roles/Templates/Activity tabs. */}
        <TabBar
          tabs={[
            { id: "team",      label: "Team" },
            { id: "roles",     label: "Roles" },
            { id: "templates", label: "Templates" },
            { id: "activity",  label: "Activity" },
          ]}
          activeTab={tab}
          onTabChange={(id) => setTab(id as Tab)}
        />

        <div key={tab} className="vance-tab-content">
        {tab === "team" && (
          agents.length === 0 ? (
            <div style={{ padding: "72px 40px", textAlign: "center", border: "0.5px dashed var(--border)", borderRadius: 16, background: "var(--surface)" }}>
              <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 26, color: "var(--ink)", margin: 0 }}>Build your team.</h3>
              <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "10px auto 16px", maxWidth: 360, lineHeight: 1.6 }}>Pick a template to start, or build one from scratch.</p>
              <button onClick={() => setTab("templates")} className="v-btn v-btn--primary v-focus">
                See templates
                <span className="v-btn-icon"><IconArrowRight size={15} stroke={1.6} /></span>
              </button>
            </div>
          ) : (
            <div className="agents-roster" style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gridAutoRows: "minmax(168px, auto)", gap: 12 }}>
              {agents.map((a, i) => (
                <AgentCard
                  key={a.id}
                  agent={a}
                  // Asymmetric bento: lead agent reads wide+tall, then a rolling
                  // 4/2/3/3 column rhythm so the grid never feels like equal tiles.
                  span={agentSpan(i, agents.length)}
                  isDefault={defaultAgentId === a.id}
                  menuOpen={openMenuAgentId === a.id}
                  onOpenDrawer={() => setDrawerAgentId(a.id)}
                  onOpenMenu={() => setOpenMenuAgentId(a.id)}
                  onCloseMenu={() => setOpenMenuAgentId(null)}
                  onEdit={() => { setEditingAgent(a); setOpenMenuAgentId(null); }}
                  onRemove={() => { setRemovingAgent(a); setOpenMenuAgentId(null); }}
                  onSetDefault={() => { agentsHook.setDefaultAgent(a.id); toast(`${a.name} is now your default agent`, { type: "success" }); }}
                  onToggleEnabled={() => { const next = !a.enabled; agentsHook.setEnabled(a.id, next); toast(next ? `${a.name} enabled` : `${a.name} paused`); }}
                  onDuplicate={() => { agentsHook.duplicate(a.id); toast(`Duplicated ${a.name}`, { type: "success" }); }}
                  onTogglePin={() => {
                    if (!a.pinned) {
                      const pinnedCount = agents.filter((x) => x.pinned).length;
                      if (pinnedCount >= 3) {
                        toast("You can pin up to 3 agents", { type: "error" });
                        return;
                      }
                      agentsHook.update(a.id, { pinned: true });
                      toast(`${a.name} pinned to the sidebar`, { type: "success" });
                      return;
                    }
                    agentsHook.update(a.id, { pinned: false });
                    toast(`${a.name} unpinned`);
                  }}
                  onRun={() => {
                    // Mirror the drawer's send-task contract exactly: lock the
                    // route, go home, start a fresh chat, then signal the run.
                    try { localStorage.setItem("ghost:agents:active_route", a.id); } catch { /* noop */ }
                    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "home" } }));
                    window.dispatchEvent(new CustomEvent("ghost:new-chat"));
                    window.dispatchEvent(new CustomEvent("ghost:agents:run", { detail: { agentId: a.id, agentName: a.name } }));
                    toast(`${a.name} is ready for your task`, { type: "success" });
                  }}
                />
              ))}
            </div>
          )
        )}

        {tab === "roles" && (
          <RoleRowsTable
            agents={agents}
            recentActivity={agentsHook.recentActivity}
          />
        )}

        {tab === "templates" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12 }}>
            <button
              type="button"
              onClick={() => setDesigning(true)}
              className="v-focus"
              style={{ padding: 16, textAlign: "left", cursor: "pointer", borderRadius: "var(--r-card, 14px)", border: "0.5px dashed var(--border-2)", background: "var(--surface)", display: "flex", flexDirection: "column", gap: 8 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span aria-hidden style={{ width: 34, height: 34, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--ink)", color: "var(--surface)", fontFamily: "var(--font-display)", fontSize: 19, lineHeight: 1, paddingBottom: 2 }}>V</span>
                <div>
                  <div style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>Design with Vance</div>
                  <div style={{ fontSize: 11, color: "var(--ink-3)" }}>AI-authored</div>
                </div>
              </div>
              <p style={{ fontSize: 12, color: "var(--ink-2)", lineHeight: 1.5, margin: 0 }}>Describe what you need. Vance designs a new agent, name, avatar, personality, and tools, for you to review and add.</p>
            </button>
            {AGENT_TEMPLATES.map((t) => {
              const installed = installedRoles.has(t.role);
              const existing = installed ? agents.find((a) => a.role === t.role) ?? null : null;
              return (
                <div key={t.role + t.name} className="v-card" style={{ padding: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    <AgentAvatar role={t.role} type={t.avatar_type} accentHex={t.accent_hex} size={34} />
                    <div>
                      <div style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{t.name}</div>
                      <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{t.role}</div>
                    </div>
                  </div>
                  <p style={{ fontSize: 12, color: "var(--ink-2)", lineHeight: 1.5, marginBottom: 12 }}>{t.description}</p>
                  {installed && existing ? (
                    <TemplateRemoveButton onRemove={() => setRemovingAgent(existing)} />
                  ) : (
                    <button
                      onClick={() => handleAdd(t)}
                      className="v-btn v-btn--primary v-btn--block v-focus"
                    >
                      Add to team
                      <span className="v-btn-icon"><IconArrowRight size={14} stroke={1.6} /></span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tab === "activity" && <ActivityTab agents={agents} />}
        </div>
        </>
        )}
      </div>
    </ScrollArea>
      )}

      {editingAgent && (
        <EditAgentModal
          agent={editingAgent}
          onClose={() => setEditingAgent(null)}
          onSave={(patch) => {
            agentsHook.update(editingAgent.id, patch);
            setEditingAgent(null);
          }}
        />
      )}

      {removingAgent && (
        <RemoveAgentDialog
          agent={removingAgent}
          onClose={() => setRemovingAgent(null)}
          onConfirm={() => {
            agentsHook.remove(removingAgent.id);
            setRemovingAgent(null);
            toast(`${removingAgent.name} removed from your team`);
          }}
        />
      )}

      {drawerAgent && (
        <AgentDetailDrawer
          agent={drawerAgent}
          recentRuns={agentsHook.recentActivity(drawerAgent.id, 6)}
          onClose={() => setDrawerAgentId(null)}
        />
      )}

      {designing && (
        <AgentDesigner
          existingNames={agents.map((a) => a.name)}
          onClose={() => setDesigning(false)}
          onCreate={(a) => {
            agentsHook.create(a);
            setDesigning(false);
            setTab("team");
            toast(`${a.name} added to your team`, { type: "success" });
          }}
        />
      )}
    </div>
  );
}

// Sprint 10 — always labelled "Remove", styled as destructive. Unified on the
// shared .v-btn--danger role so the outline + hover wash track the system.
function TemplateRemoveButton({ onRemove }: { onRemove: () => void }) {
  return (
    <button onClick={onRemove} className="v-btn v-btn--danger v-btn--block v-focus">
      <IconTrash size={13} stroke={1.5} style={{ flexShrink: 0 }} />
      Remove
    </button>
  );
}

// Roster status tones → palette. Working = green affirmation; waiting = ochre
// (the one trust moment that earns ochre); error = error; rest = quiet ink.
const ROSTER_TONE: Record<"working" | "waiting" | "idle" | "paused" | "error", string> = {
  working: "var(--success)",
  waiting: "var(--approval)",
  idle:    "var(--ink-3)",
  paused:  "var(--ink-4)",
  error:   "var(--error)",
};

function AgentCard({ agent, span, isDefault, menuOpen, onOpenDrawer, onOpenMenu, onCloseMenu, onEdit, onRemove, onSetDefault, onToggleEnabled, onDuplicate, onTogglePin, onRun }: {
  agent: Agent;
  span: { cols: number; rows: number };
  isDefault: boolean;
  menuOpen: boolean;
  onOpenDrawer: () => void;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onSetDefault: () => void;
  onToggleEnabled: () => void;
  onDuplicate: () => void;
  onTogglePin: () => void;
  onRun: () => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      onCloseMenu();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen, onCloseMenu]);

  const status = statusMeaning(agent);
  const toneColor = ROSTER_TONE[status.tone];
  const lead = span.cols >= 4;       // the wide+tall feature card
  const tools = agent.tools_allowed;
  const shownTools = lead ? tools.slice(0, 5) : tools.slice(0, 3);
  const extraTools = tools.length - shownTools.length;

  return (
    <div
      className="v-card v-card-pressable agent-tile v-focus"
      role="button"
      tabIndex={0}
      aria-label={`Open ${agent.name} details`}
      onClick={onOpenDrawer}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenDrawer(); }
      }}
      style={{
        gridColumn: `span ${span.cols}`,
        gridRow: `span ${span.rows}`,
        position: "relative",
        display: "flex",
        flexDirection: "column",
        padding: lead ? "24px 24px" : "16px 16px",
        opacity: agent.enabled ? 1 : 0.6,
        // Default agent reads as the anchor with a quiet inner ink hairline.
        boxShadow: isDefault ? "inset 0 0 0 1px var(--ink)" : undefined,
        overflow: "hidden",
        cursor: "pointer",
      }}
    >

      <button
        ref={triggerRef}
        onClick={(e) => { e.stopPropagation(); menuOpen ? onCloseMenu() : onOpenMenu(); }}
        className="hover-reveal v-focus v-tip"
        data-tip="More actions"
        aria-label="More actions"
        style={{
          position: "absolute", top: 10, right: 10,
          background: "transparent", border: "none", padding: 4, borderRadius: 6,
          cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
          color: "var(--ink-3)",
        }}
      >
        <IconDotsVertical size={15} stroke={1.5} />
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute", top: 34, right: 10,
            background: "var(--surface)", border: "0.5px solid var(--border)",
            borderRadius: "var(--r-card)", padding: "4px 0", minWidth: 168, zIndex: 30,
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <MenuItem onClick={onEdit}>Edit</MenuItem>
          <MenuItem onClick={onRemove} danger>Remove from team</MenuItem>
        </div>
      )}

      {/* Lead with the ROLE — this is who the agent is, before its given name. */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: lead ? 14 : 10 }}>
        <AgentAvatar role={agent.role} type={agent.avatar_type} accentHex={agent.accent_hex} size={lead ? 46 : 38} />
        <div style={{ flex: 1, minWidth: 0, paddingRight: 16 }}>
          <div className="v-eyebrow" style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
            <span>{roleLabel(agent.role)}</span>
            {isDefault && <span style={{ color: "var(--ink-4)", letterSpacing: "0.08em" }}>· Default</span>}
          </div>
          <div style={{
            fontFamily: "var(--font-display)", fontWeight: 300,
            fontSize: lead ? 27 : 20, lineHeight: 1.05, letterSpacing: "-0.01em",
            color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}>
            {agent.name}
          </div>
        </div>
      </div>

      <p style={{
        fontSize: lead ? 13 : 12, color: "var(--ink-2)", lineHeight: 1.6, margin: 0,
        marginBottom: 14, maxWidth: lead ? "60ch" : undefined,
        display: "-webkit-box", WebkitLineClamp: lead ? 3 : 2, WebkitBoxOrient: "vertical", overflow: "hidden",
      }}>
        {agent.description}
      </p>

      {/* Tool families as quiet pills. */}
      {tools.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          {shownTools.map((tool) => (
            <span key={tool} className="v-pill" style={{ padding: "3px 9px", fontSize: 11, color: "var(--ink-3)" }}>
              {toolFamilyLabel(tool)}
            </span>
          ))}
          {extraTools > 0 && (
            <span className="v-eyebrow" style={{ alignSelf: "center", color: "var(--ink-4)" }}>+{extraTools}</span>
          )}
        </div>
      )}

      {/* Footer: meaningful status (word + echoing dot) on the left, actions reveal on the right. */}
      <div style={{ marginTop: "auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", rowGap: 8 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <span aria-hidden style={{
            width: 7, height: 7, borderRadius: 999, background: toneColor, flexShrink: 0,
            boxShadow: status.tone === "working" || status.tone === "waiting"
              ? `0 0 0 3px ${status.tone === "working" ? "var(--success-bg)" : "color-mix(in srgb, var(--approval) 16%, transparent)"}`
              : "none",
          }} />
          <span style={{ fontSize: 12, color: status.tone === "idle" || status.tone === "paused" ? "var(--ink-3)" : "var(--ink-2)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {status.word}
          </span>
        </span>

        <div className="hover-reveal" style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5, flexWrap: "wrap", rowGap: 5, marginLeft: "auto" }}>
          <CardAction onClick={onTogglePin} tip={agent.pinned ? "Unpin from sidebar" : "Pin to sidebar"} active={Boolean(agent.pinned)}>
            {agent.pinned ? <IconPinned size={13} stroke={1.5} /> : <IconPin size={13} stroke={1.5} />}
          </CardAction>
          {!isDefault && <CardAction onClick={onSetDefault} tip="Make this your default agent">Default</CardAction>}
          <CardAction onClick={onDuplicate} tip="Duplicate this agent">Duplicate</CardAction>
          <CardAction onClick={onToggleEnabled} tip={agent.enabled ? "Pause this agent" : "Enable this agent"}>{agent.enabled ? "Pause" : "Enable"}</CardAction>
          <button
            onClick={(e) => { e.stopPropagation(); onRun(); }}
            disabled={!agent.enabled}
            className="v-btn v-btn--primary v-btn--sm v-focus"
          >
            Run task
            <span className="v-btn-icon"><IconArrowRight size={13} stroke={1.6} /></span>
          </button>
        </div>
      </div>
    </div>
  );
}

// Quiet ghost-action used in the roster card footer — hover lifts, focus rings.
// Clicks stopPropagation so a footer action never also opens the drawer; the
// hint rides the shared .v-tip tooltip.
function CardAction({ children, onClick, tip, active }: { children: React.ReactNode; onClick: () => void; tip?: string; active?: boolean }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={"v-focus" + (tip ? " v-tip" : "")}
      data-tip={tip}
      style={{
        background: active || hover ? "var(--bg-3)" : "transparent",
        border: "0.5px solid var(--border)",
        color: "var(--ink-2)",
        borderRadius: 6,
        padding: "4px 9px",
        fontSize: 12,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        transition: "background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease)",
      }}
    >
      {children}
    </button>
  );
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        width: "100%",
        height: 32,
        padding: "0 12px",
        fontSize: 13,
        background: hover ? "var(--bg-2)" : "transparent",
        border: "none",
        color: danger ? "var(--error)" : "var(--ink)",
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      {children}
    </button>
  );
}

// Sprint 6 §10 — animated overlay used by both modals.
function ModalOverlay({ children, onClose, cardWidth, cardPadding }: {
  children: React.ReactNode;
  onClose: () => void;
  cardWidth: number;
  cardPadding: number;
}) {
  const [animateIn, setAnimateIn] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setAnimateIn(true));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        zIndex: 200,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: animateIn ? 1 : 0,
        transition: "opacity 150ms ease-out",
      }}
    >
      <div
        style={{
          width: cardWidth,
          maxHeight: "80vh",
          overflow: "auto",
          background: "var(--surface)",
          border: "0.5px solid var(--border)",
          borderRadius: 14,
          padding: cardPadding,
          opacity: animateIn ? 1 : 0,
          transform: animateIn ? "scale(1)" : "scale(0.96)",
          transition: "opacity 150ms ease-out, transform 150ms ease-out",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function EditAgentModal({ agent, onClose, onSave }: {
  agent: Agent;
  onClose: () => void;
  onSave: (patch: Partial<Agent>) => void;
}) {
  const [name, setName] = useState<string>(agent.name);
  const [role, setRole] = useState<string>(agent.role);
  const [description, setDescription] = useState<string>(agent.description);
  const [tools, setTools] = useState<string[]>(agent.tools_allowed ?? []);
  const [newTool, setNewTool] = useState<string>("");
  const [avatarType, setAvatarType] = useState<AvatarType>(agent.avatar_type ?? roleToAvatarType(agent.role));

  const canSave = name.trim().length > 0 && role.trim().length > 0;

  const addTool = () => {
    const v = newTool.trim();
    if (!v) return;
    if (tools.includes(v)) { setNewTool(""); return; }
    setTools([...tools, v]);
    setNewTool("");
  };

  const removeTool = (t: string) => setTools(tools.filter((x) => x !== t));

  const handleSave = () => {
    if (!canSave) return;
    onSave({
      name: name.trim(),
      role: role.trim() as Agent["role"],
      avatar_type: avatarType,
      description: description.trim(),
      tools_allowed: tools as Agent["tools_allowed"],
    });
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    height: 36,
    background: "var(--surface)",
    border: "0.5px solid var(--border)",
    borderRadius: 8,
    padding: "8px 12px",
    fontSize: 13,
    color: "var(--ink)",
    outline: "none",
    boxSizing: "border-box",
  };

  return (
    <ModalOverlay onClose={onClose} cardWidth={480} cardPadding={24}>
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0, marginBottom: 16 }}>
        Edit agent
      </h2>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Field label="Name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--ink)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
            style={inputStyle}
          />
        </Field>
        <Field label="Avatar">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {AVATAR_TYPES.map((a) => {
              const on = a.type === avatarType;
              return (
                <button
                  key={a.type}
                  type="button"
                  onClick={() => setAvatarType(a.type)}
                  title={a.label}
                  aria-pressed={on}
                  style={{
                    padding: 3,
                    borderRadius: "50%",
                    border: on ? "1.5px solid var(--ink)" : "1.5px solid transparent",
                    background: "transparent",
                    cursor: "pointer",
                    lineHeight: 0,
                  }}
                >
                  <AgentAvatar type={a.type} accentHex={agent.accent_hex} size={32} />
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Role">
          <input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--ink)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
            style={inputStyle}
          />
        </Field>
        <Field label="Description">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--ink)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
            style={{
              ...inputStyle,
              height: "auto",
              minHeight: 72,
              resize: "vertical",
              fontFamily: "inherit",
              lineHeight: 1.5,
            }}
          />
        </Field>
        <Field label="Skills / tools">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
            {tools.length === 0 ? (
              <span style={{ fontSize: 11, color: "var(--ink-3)" }}>No tools added yet.</span>
            ) : (
              tools.map((t) => <Chip key={t} label={t} onRemove={() => removeTool(t)} />)
            )}
          </div>
          <input
            value={newTool}
            onChange={(e) => setNewTool(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTool(); } }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--ink)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
            placeholder="Add tool"
            style={inputStyle}
          />
        </Field>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20 }}>
        <button className="v-btn v-btn--ghost v-focus" onClick={onClose}>Cancel</button>
        <button className="v-btn v-btn--primary v-focus" onClick={handleSave} disabled={!canSave}>Save</button>
      </div>
    </ModalOverlay>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.04em", textTransform: "uppercase", fontWeight: 500 }}>{label}</span>
      {children}
    </label>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <span
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: 11,
        padding: "4px 8px",
        borderRadius: 999,
        background: "var(--bg-3)",
        color: "var(--ink-2)",
      }}
    >
      {label}
      {hover && (
        <button
          onClick={onRemove}
          style={{
            background: "transparent",
            border: "none",
            color: "var(--ink-2)",
            cursor: "pointer",
            padding: 0,
            fontSize: 12,
            lineHeight: 1,
            display: "flex",
            alignItems: "center",
          }}
          aria-label={`Remove ${label}`}
        >
          ×
        </button>
      )}
    </span>
  );
}

function RemoveAgentDialog({ agent, onClose, onConfirm }: {
  agent: Agent;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalOverlay onClose={onClose} cardWidth={360} cardPadding={20}>
      <h3 style={{ fontSize: 16, color: "var(--ink)", margin: 0 }}>
        Remove {agent.name} from your team?
      </h3>
      <p style={{ fontSize: 12, color: "var(--ink-2)", margin: "8px 0 16px" }}>
        This won't delete activity history.
      </p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button className="v-btn v-btn--ghost v-focus" onClick={onClose}>Cancel</button>
        <button className="v-btn v-btn--danger v-focus" onClick={onConfirm}>
          <IconTrash size={13} stroke={1.5} style={{ flexShrink: 0 }} />
          Remove
        </button>
      </div>
    </ModalOverlay>
  );
}

function ActivityTab({ agents }: { agents: Agent[] }) {
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();
  const active = useActiveTasks();
  const feed = useActivityFeed();

  const liveCount = active.filter((t) => t.status === "running").length;
  const approvalCount = (pending.approvals?.length ?? 0) + (bridge.approvals?.length ?? 0);
  const bridgeCount = bridge.approvals?.length ?? 0;

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginBottom: 20 }}>
        <StatCard value={String(agents.length)} label="Agents" />
        <StatCard value={String(liveCount)} label="Live tasks" />
        <StatCard value={String(approvalCount)} label="Approvals" />
        <StatCard value={String(bridgeCount)} label="Bridge" />
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 500, marginBottom: 10 }}>Recent events</div>
      {feed.entries.length === 0 ? (
        <div style={{ padding: 40, textAlign: "center", border: "0.5px dashed var(--border)", borderRadius: 12, background: "var(--surface)", fontSize: 13, color: "var(--ink-3)" }}>
          Nothing yet. Once your agents start working, their activity shows up here.
        </div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {feed.entries.slice(0, 50).map((e) => (
            <li key={e.id} style={{ padding: "10px 12px", borderRadius: 8, border: "0.5px solid var(--border)", background: "var(--surface)", display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
              <span style={{ color: "var(--ink-3)", fontFamily: "var(--font-mono)", fontSize: 10 }}>{new Date(e.timestamp).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
              <span style={{ color: "var(--ink)" }}>{e.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StatCard({ value, label }: { value: string; label: string }) {
  return (
    <div className="v-card" style={{ padding: "14px 16px" }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 22, color: "var(--ink)" }}>{value}</div>
      <div style={{ fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.06em", textTransform: "uppercase", marginTop: 2 }}>{label}</div>
    </div>
  );
}

/* ── Roles table (Vance doctrine) ──────────────────────────────────── */

function RoleRowsTable({
  agents,
  recentActivity,
}: {
  agents: Agent[];
  recentActivity: (id: string, limit?: number) => Array<{ ts: string; kind: string; summary: string }>;
}) {
  if (agents.length === 0) {
    return (
      <div style={{
        padding: 48, textAlign: "center",
        border: "0.5px dashed var(--border)", borderRadius: 14,
        background: "var(--surface)",
      }}>
        <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0 }}>
          No roles yet.
        </h3>
        <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "8px auto 0", maxWidth: 360 }}>
          Add an agent from Templates to populate roles.
        </p>
      </div>
    );
  }
  return (
    <div style={{
      background: "var(--surface)", border: "0.5px solid var(--border)",
      borderRadius: 10, overflow: "hidden",
    }}>
      <div style={{
        display: "grid",
        gridTemplateColumns: "1.1fr 1.3fr 0.7fr 0.6fr 0.9fr 0.9fr 1.1fr",
        gap: 16, padding: "10px 16px",
        borderBottom: "0.5px solid var(--border)",
        background: "var(--bg-3)",
        fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
        textTransform: "uppercase", color: "var(--ink-3)",
      }}>
        <span>Role</span><span>Tools</span><span>Memory</span>
        <span>Risk</span><span>Budget</span><span>Approval</span><span>Last activity</span>
      </div>
      {agents.map((a) => {
        const recent = recentActivity(a.id, 1)[0] ?? null;
        const tier = riskTier(a);
        return (
          <div
            key={a.id}
            style={{
              display: "grid",
              gridTemplateColumns: "1.1fr 1.3fr 0.7fr 0.6fr 0.9fr 0.9fr 1.1fr",
              gap: 16, padding: "14px 16px",
              borderBottom: "0.5px solid var(--border)",
              alignItems: "baseline",
              fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)",
            }}
          >
            <div>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 17, letterSpacing: "-0.005em" }}>
                {a.name}
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                {roleLabel(a.role)}
              </div>
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.5 }}>
              {a.tools_allowed.length === 0 ? "—" : a.tools_allowed.map(toolFamilyLabel).join(", ")}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)" }}>
              {a.memory_scope}
            </div>
            <div>
              <span style={{
                fontFamily: "var(--font-mono)", fontSize: 11,
                letterSpacing: "0.08em", textTransform: "uppercase",
                color: tier === "high" ? "var(--ink)" : "var(--ink-2)",
                padding: "2px 6px",
                border: "0.5px solid " + (tier === "high" ? "var(--ink)" : "var(--border-2)"),
                borderRadius: 3,
              }}>
                {tier}
              </span>
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)" }}>
              {budgetLabel(a)}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)" }}>
              {approvalLabel(a)}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", lineHeight: 1.4 }}>
              {recent ? (
                <>
                  <div style={{ color: "var(--ink-2)" }}>{recent.summary}</div>
                  <div>{new Date(recent.ts).toLocaleString()}</div>
                </>
              ) : (
                <span style={{ fontStyle: "italic", color: "var(--ink-3)" }}>no activity</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
