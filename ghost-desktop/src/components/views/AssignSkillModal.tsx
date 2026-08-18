/**
 * AssignSkillModal - assign a marketplace skill/plugin to one or more agents.
 *
 * Two paths:
 *   1. Manual multi-select - tick the agents, Save. Reuses useAgents().update
 *      (optimistic + persisted via PATCH), so the app stays in sync.
 *   2. Permission box - grant Vance a standing permission to assign skills on
 *      its own. On grant, Vance picks the best-fit agents by a transparent
 *      heuristic and assigns now, reporting exactly what it did.
 *
 * House style: no em dashes. Ochre (var(--approval)) is used ONLY for the
 * trust/permission surface.
 */

import { useEffect, useMemo, useState } from "react";
import {
  IconX, IconCheck, IconLoader2, IconUsers, IconShieldCheck, IconSparkles,
} from "@tabler/icons-react";
import { useAgents } from "../../hooks/useAgents";
import { agentsApi } from "../../api/agents";
import { supabase } from "../../supabase";
import type { MarketplaceItem } from "../../hooks/useMarketplace";
import type { Agent } from "../../types/agents";

async function getToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

const KIND_LABEL: Record<string, string> = { skill: "Skill", plugin: "Plugin", mcp: "MCP", tool: "Tool" };

/** Transparent best-fit heuristic: keyword overlap between the skill and each
 *  agent's role/name/description/tools. Falls back to the orchestrator (Vance). */
function suggestAgents(skill: MarketplaceItem, agents: Agent[]): string[] {
  const terms = `${skill.category} ${skill.name} ${(skill.tags || []).join(" ")} ${skill.summary}`.toLowerCase();
  const words = Array.from(new Set(terms.split(/[^a-z0-9]+/).filter((t) => t.length > 3)));
  const scored = agents.map((a) => {
    const hay = `${a.role} ${a.name} ${a.description} ${(a.tools_allowed || []).join(" ")}`.toLowerCase();
    let score = 0;
    for (const w of words) if (hay.includes(w)) score += 1;
    return { id: a.id, score };
  });
  const hits = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).map((s) => s.id);
  if (hits.length) return hits.slice(0, 4);
  const def = agents.find((a) => a.id === "vance") || agents[0];
  return def ? [def.id] : [];
}

export function AssignSkillModal({ open, skill, onClose }: {
  open: boolean; skill: MarketplaceItem | null; onClose: () => void;
}) {
  const { agents, update } = useAgents();
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [permGranted, setPermGranted] = useState(false);
  const [permBusy, setPermBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);

  const skillId = skill?.id ?? "";

  useEffect(() => {
    if (!open || !skill) return;
    const init: Record<string, boolean> = {};
    for (const a of agents) init[a.id] = (a.assigned_skills || []).includes(skill.id);
    setChecked(init);
    setSavedMsg(null);
    setAutoMsg(null);
    void (async () => {
      const tok = await getToken();
      if (tok) setPermGranted(await agentsApi.getAssignPermission(tok));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, skillId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const selectedCount = useMemo(() => Object.values(checked).filter(Boolean).length, [checked]);

  if (!open || !skill) return null;

  const toggle = (id: string) => { setChecked((c) => ({ ...c, [id]: !c[id] })); setSavedMsg(null); };

  const applySelection = async () => {
    setSaving(true);
    const tok = await getToken();
    let added = 0, removed = 0;
    for (const a of agents) {
      const has = (a.assigned_skills || []).includes(skill.id);
      const want = !!checked[a.id];
      if (has === want) continue;
      const next = want
        ? [...(a.assigned_skills || []), skill.id]
        : (a.assigned_skills || []).filter((s) => s !== skill.id);
      update(a.id, { assigned_skills: next });
      if (want) added++; else removed++;
      if (tok) void agentsApi.logActivity(tok, a.id, "skill_assigned", `${want ? "Assigned" : "Removed"} skill: ${skill.name}`);
    }
    setSaving(false);
    setSavedMsg(added || removed ? `Saved. ${added} added${removed ? `, ${removed} removed` : ""}.` : "No changes to save.");
  };

  const grantAndAutoAssign = async () => {
    setPermBusy(true);
    const tok = await getToken();
    if (tok) await agentsApi.setAssignPermission(tok, true);
    setPermGranted(true);
    const picks = suggestAgents(skill, agents);
    const names: string[] = [];
    for (const id of picks) {
      const a = agents.find((x) => x.id === id);
      if (!a) continue;
      if (!(a.assigned_skills || []).includes(skill.id)) {
        update(a.id, { assigned_skills: [...(a.assigned_skills || []), skill.id] });
        if (tok) void agentsApi.logActivity(tok, a.id, "skill_assigned", `Vance assigned skill: ${skill.name}`);
      }
      names.push(a.name);
    }
    setChecked((c) => { const n = { ...c }; for (const id of picks) n[id] = true; return n; });
    setAutoMsg(names.length ? `Vance assigned this to ${names.join(", ")}.` : "No suitable agent found.");
    setPermBusy(false);
  };

  const revoke = async () => {
    setPermBusy(true);
    const tok = await getToken();
    if (tok) await agentsApi.setAssignPermission(tok, false);
    setPermGranted(false);
    setAutoMsg(null);
    setPermBusy(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Assign ${skill.name} to agents`}
      style={{
        position: "fixed", inset: 0, zIndex: 200,
        background: "rgba(17,17,16,0.34)",
        display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--s-6)",
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{
        width: "min(560px, 100%)", maxHeight: "calc(100vh - 80px)",
        background: "var(--surface)", border: "0.5px solid var(--border-2)",
        borderRadius: "var(--r-card)", boxShadow: "0 24px 64px rgba(0,0,0,0.18)",
        display: "flex", flexDirection: "column", overflow: "hidden",
      }}>
        {/* Header */}
        <header style={{ padding: "var(--s-5) var(--s-5) var(--s-4)", borderBottom: "0.5px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-3)", display: "flex", alignItems: "center", gap: 6 }}>
              <IconUsers size={13} stroke={1.6} /> Assign {KIND_LABEL[skill.kind] ?? "skill"} to agents
            </div>
            <button type="button" onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", color: "var(--ink-3)", cursor: "pointer", display: "flex", padding: 2 }}>
              <IconX size={18} stroke={1.7} />
            </button>
          </div>
          <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: "var(--text-xl)", lineHeight: "var(--lh-tight)", color: "var(--ink)", margin: "var(--s-2) 0 0", letterSpacing: "-0.01em" }}>
            {skill.name}
          </h2>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", color: "var(--ink-3)", margin: "var(--s-1) 0 0" }}>
            Pick the agents that may use this. They can use it on tasks you approve.
          </p>
        </header>

        {/* Agent checklist */}
        <div style={{ flex: 1, overflowY: "auto", padding: "var(--s-4) var(--s-5)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--s-2)" }}>
            {agents.map((a) => {
              const on = !!checked[a.id];
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => toggle(a.id)}
                  style={{
                    display: "flex", alignItems: "center", gap: "var(--s-3)", width: "100%", textAlign: "left",
                    padding: "var(--s-2) var(--s-3)", borderRadius: "var(--r-control)", cursor: "pointer",
                    border: `0.5px solid ${on ? "var(--ink)" : "var(--border)"}`,
                    background: on ? "var(--bg-2)" : "transparent",
                    transition: "border-color var(--dur-1) var(--ease), background var(--dur-1) var(--ease)",
                  }}
                >
                  <span style={{
                    width: 18, height: 18, flex: "none", borderRadius: 5, display: "inline-flex", alignItems: "center", justifyContent: "center",
                    border: `1.5px solid ${on ? "var(--ink)" : "var(--border-2)"}`, background: on ? "var(--ink)" : "transparent",
                  }}>
                    {on && <IconCheck size={12} stroke={3} style={{ color: "var(--bg)" }} />}
                  </span>
                  <span style={{
                    width: 28, height: 28, flex: "none", borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center",
                    border: `1px solid ${a.accent_hex}`, color: a.accent_hex, fontSize: 13, fontFamily: "var(--font-ui)",
                  }}>{a.avatar_glyph}</span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "block", fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "var(--text-base)", color: "var(--ink)", lineHeight: "var(--lh-tight)" }}>{a.name}</span>
                    <span style={{ display: "block", fontFamily: "var(--font-ui)", fontSize: "var(--text-xs)", color: "var(--ink-3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.role}</span>
                  </span>
                </button>
              );
            })}
            {agents.length === 0 && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", color: "var(--ink-3)" }}>No agents yet. Create one in the Agents tab first.</p>
            )}
          </div>

          {/* Permission box (trust surface = ochre) */}
          <div style={{
            marginTop: "var(--s-4)", padding: "var(--s-3) var(--s-4)", borderRadius: "var(--r-control)",
            border: "0.5px solid var(--border)", borderLeft: "2px solid var(--approval)", background: "var(--bg-2)",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "var(--text-base)", color: "var(--ink)" }}>
              <IconShieldCheck size={16} stroke={1.7} style={{ color: "var(--approval)" }} /> Let Vance assign skills on its own
            </div>
            <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", color: "var(--ink-2)", margin: "var(--s-2) 0 var(--s-3)", lineHeight: "var(--lh-snug)" }}>
              Grant a standing permission for Vance to assign skills to the agents it judges best fit, and to log every assignment. You can revoke this anytime.
            </p>
            {permGranted ? (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--s-3)", flexWrap: "wrap" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--approval)" }}>
                  <IconCheck size={14} stroke={2.2} /> Permission granted
                </span>
                <button type="button" onClick={revoke} disabled={permBusy} style={{ background: "none", border: "none", color: "var(--ink-3)", cursor: "pointer", fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", textDecoration: "underline" }}>Revoke</button>
              </div>
            ) : (
              <button type="button" onClick={grantAndAutoAssign} disabled={permBusy} style={{
                display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: "var(--r-control)",
                border: "0.5px solid var(--approval)", background: "transparent", color: "var(--approval)",
                fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "var(--text-sm)", cursor: permBusy ? "default" : "pointer",
              }}>
                {permBusy ? <IconLoader2 size={14} className="v-spin" /> : <IconSparkles size={14} stroke={1.7} />} Grant and assign now
              </button>
            )}
            {autoMsg && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", color: "var(--ink-2)", margin: "var(--s-2) 0 0" }}>{autoMsg}</p>
            )}
          </div>
        </div>

        {/* Footer */}
        <footer style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "var(--s-3) var(--s-5)", borderTop: "0.5px solid var(--border)", background: "var(--bg-2)" }}>
          <span style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", color: "var(--ink-3)" }}>
            {savedMsg || `${selectedCount} selected`}
          </span>
          <div style={{ display: "flex", gap: "var(--s-2)" }}>
            <button type="button" onClick={onClose} style={{ padding: "8px 14px", borderRadius: "var(--r-control)", border: "0.5px solid var(--border)", background: "transparent", color: "var(--ink-2)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-base)", cursor: "pointer" }}>Close</button>
            <button type="button" onClick={applySelection} disabled={saving} style={{
              display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: "var(--r-control)",
              border: "none", background: "var(--ink)", color: "var(--bg)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-base)",
              cursor: saving ? "default" : "pointer", opacity: saving ? 0.7 : 1,
            }}>
              {saving ? <><IconLoader2 size={15} className="v-spin" /> Saving...</> : <><IconCheck size={15} stroke={2} /> Save assignment</>}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default AssignSkillModal;
