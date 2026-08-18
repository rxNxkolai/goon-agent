/**
 * MarketplaceView - the Agent Skills Marketplace.
 *
 * Browse curated skills/tools/MCPs (with author credit, description, source
 * link) PLUS the user's own local ~/.claude skills + plugins ("My Library").
 * Search + filter by kind/category/source. skill/plugin catalog entries install
 * via the import pipeline ("Add to Vance"); tool/mcp route to Settings/dev-setup;
 * local items are already on disk. House style: no em dashes. Ochre = trust only.
 */

import { useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  IconBrandGithub, IconCircleCheckFilled, IconDownload, IconLoader2,
  IconBuildingStore, IconCheck, IconAlertTriangle, IconSearch, IconFolder, IconUsers,
} from "@tabler/icons-react";
import { useMarketplace, type MarketplaceItem, type InstallResult } from "../../hooks/useMarketplace";
import { AssignSkillModal } from "./AssignSkillModal";

function openRepo(url: string) {
  if (!url) return;
  const api = (window as unknown as { electronAPI?: { shell?: { openExternal?: (u: string) => void } } }).electronAPI;
  if (api?.shell?.openExternal) api.shell.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

const KIND_LABEL: Record<string, string> = { skill: "Skill", plugin: "Plugin", mcp: "MCP", tool: "Tool" };
const KINDS: { key: string; label: string }[] = [
  { key: "all", label: "All kinds" }, { key: "skill", label: "Skills" },
  { key: "plugin", label: "Plugins" }, { key: "mcp", label: "MCP" }, { key: "tool", label: "Tools" },
];

export function MarketplaceView(_props: { session: Session | null; getAuthHeaders?: () => Record<string, string> }) {
  const { items, local, categories, loading, error, installingId, results, install, reload } = useMarketplace();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [cat, setCat] = useState("All");
  const [assignTarget, setAssignTarget] = useState<MarketplaceItem | null>(null);

  const all = useMemo(() => [...items, ...local], [items, local]);
  const catChips = useMemo(() => {
    const set = ["All"];
    if (local.length) set.push("My Library");
    for (const c of categories) if (!set.includes(c)) set.push(c);
    return set;
  }, [categories, local.length]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((it) => {
      if (kind !== "all" && it.kind !== kind) return false;
      if (cat === "My Library") { if (it.source !== "local") return false; }
      else if (cat !== "All" && it.category !== cat) return false;
      if (q) {
        const hay = `${it.name} ${it.summary} ${it.author} ${(it.tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [all, query, kind, cat]);

  return (
    <div style={{ width: "100%", maxWidth: "var(--content-wide)", margin: "0 auto", padding: "var(--s-5) var(--s-4) var(--s-8)" }}>
      <header style={{ marginBottom: "var(--s-4)" }}>
        <div className="v-eyebrow" style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--ink-3)" }}>
          <IconBuildingStore size={13} stroke={1.6} /> MARKETPLACE
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: "var(--text-2xl)", letterSpacing: "-0.01em", color: "var(--ink)", margin: "var(--s-1) 0 0", lineHeight: "var(--lh-tight)" }}>
          Agent Skills Marketplace
        </h1>
        <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-base)", color: "var(--ink-2)", margin: "var(--s-2) 0 0", maxWidth: "62ch", lineHeight: "var(--lh-snug)" }}>
          Curated skills, tools, and connectors plus your own library. Each is credited to its author and links to its source. Audited before listing.
        </p>
      </header>

      {/* Search */}
      <div style={{ position: "relative", marginBottom: "var(--s-3)", maxWidth: 520 }}>
        <IconSearch size={15} stroke={1.7} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--ink-3)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search skills, plugins, tools..."
          style={{
            width: "100%", padding: "9px 12px 9px 34px", borderRadius: "var(--r-control)",
            border: "0.5px solid var(--border)", background: "var(--surface)", color: "var(--ink)",
            fontFamily: "var(--font-ui)", fontSize: "var(--text-base)", outline: "none",
          }}
        />
      </div>

      {/* Kind filter */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)", marginBottom: "var(--s-2)" }}>
        {KINDS.map((k) => (
          <Chip key={k.key} active={kind === k.key} onClick={() => setKind(k.key)} label={k.label} />
        ))}
      </div>
      {/* Category / source filter */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)", marginBottom: "var(--s-4)" }}>
        {catChips.map((c) => (
          <Chip key={c} active={cat === c} onClick={() => setCat(c)} label={c}
            icon={c === "My Library" ? <IconFolder size={12} stroke={1.7} /> : undefined} />
        ))}
      </div>

      {loading && <p style={{ color: "var(--ink-3)", fontSize: "var(--text-base)" }}>Loading the marketplace...</p>}
      {error && !loading && (
        <div style={{ padding: "var(--s-4)", borderRadius: "var(--r-card)", border: "0.5px solid var(--border)", background: "var(--bg-2)", color: "var(--ink-2)", fontSize: "var(--text-base)" }}>
          {error} <button type="button" onClick={reload} style={{ marginLeft: 8, textDecoration: "underline", background: "none", border: "none", color: "var(--ink)", cursor: "pointer" }}>Retry</button>
        </div>
      )}

      {!loading && !error && (
        <>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--ink-3)", marginBottom: "var(--s-3)" }}>{shown.length} of {all.length} items</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(296px, 1fr))", gap: "var(--s-4)" }}>
            {shown.map((item) => (
              <MarketplaceCard key={item.id} item={item} installing={installingId === item.id} result={results[item.id]} onInstall={() => install(item)} onAssign={() => setAssignTarget(item)} />
            ))}
          </div>
        </>
      )}

      <AssignSkillModal open={!!assignTarget} skill={assignTarget} onClose={() => setAssignTarget(null)} />
    </div>
  );
}

function Chip({ active, onClick, label, icon }: { active: boolean; onClick: () => void; label: string; icon?: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 5, padding: "5px 12px", borderRadius: 999, cursor: "pointer",
      fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)", fontWeight: 500, border: "0.5px solid var(--border)",
      background: active ? "var(--ink)" : "transparent", color: active ? "var(--bg)" : "var(--ink-2)",
      transition: "background var(--dur-1) var(--ease), color var(--dur-1) var(--ease)",
    }}>{icon}{label}</button>
  );
}

function MarketplaceCard({ item, installing, result, onInstall, onAssign }: {
  item: MarketplaceItem; installing: boolean; result?: InstallResult; onInstall: () => void; onAssign: () => void;
}) {
  const isLocal = item.source === "local";
  const installable = !isLocal && (item.kind === "skill" || item.kind === "plugin");
  return (
    <div className="v-card" style={{
      display: "flex", flexDirection: "column", gap: "var(--s-3)", padding: "var(--s-4)",
      borderRadius: "var(--r-card)", border: "0.5px solid var(--border)", background: "var(--surface)",
      boxShadow: "var(--shadow-1)", minHeight: 196,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--ink-3)", border: "0.5px solid var(--border)", borderRadius: "var(--r-control)", padding: "2px 7px" }}>
          {KIND_LABEL[item.kind] ?? item.kind}
        </span>
        {item.verified && !isLocal && (
          <span title="Audited before listing" style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--approval)" }}>
            <IconCircleCheckFilled size={13} /> Verified
          </span>
        )}
        {isLocal && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--ink-3)" }}>
            <IconFolder size={12} stroke={1.8} /> Local
          </span>
        )}
        <span style={{ marginLeft: "auto", fontSize: "var(--text-xs)", color: "var(--ink-3)" }}>{item.category}</span>
      </div>

      <div>
        <h3 style={{ fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "var(--text-lg)", color: "var(--ink)", margin: 0, lineHeight: "var(--lh-tight)" }}>{item.name}</h3>
        <p style={{ fontFamily: "var(--font-ui)", fontSize: "var(--text-base)", color: "var(--ink-2)", margin: "var(--s-2) 0 0", lineHeight: "var(--lh-snug)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{item.summary}</p>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "var(--s-3)", marginTop: "auto", fontSize: "var(--text-sm)", color: "var(--ink-3)" }}>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>by {item.author}</span>
        {item.repo_url && (
          <button type="button" onClick={() => openRepo(item.repo_url)} title={item.repo_url} style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "none", border: "none", color: "var(--ink-2)", cursor: "pointer", fontSize: "var(--text-sm)", flex: "none" }}>
            <IconBrandGithub size={14} stroke={1.6} /> Source
          </button>
        )}
        <span style={{ marginLeft: "auto", fontSize: "var(--text-xs)", flex: "none" }}>{item.license}</span>
      </div>

      <div style={{ borderTop: "0.5px solid var(--border)", paddingTop: "var(--s-3)" }}>
        {isLocal ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "8px 12px", borderRadius: "var(--r-control)", background: "var(--bg-2)", color: "var(--ink-2)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-base)" }}>
            <IconCheck size={15} stroke={2} /> In your library
          </div>
        ) : installable ? (
          <button type="button" onClick={onInstall} disabled={installing} className="v-btn-primary" style={{
            width: "100%", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "8px 12px",
            borderRadius: "var(--r-control)", border: "none", cursor: installing ? "default" : "pointer",
            background: "var(--ink)", color: "var(--bg)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-base)",
            opacity: installing ? 0.7 : 1, transition: "opacity var(--dur-1) var(--ease)",
          }}>
            {installing ? <><IconLoader2 size={15} className="v-spin" /> Adding...</> : <><IconDownload size={15} stroke={1.7} /> Add to Vance</>}
          </button>
        ) : (
          <button type="button" onClick={() => openRepo(item.repo_url)} style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--r-control)", border: "0.5px solid var(--border)", background: "transparent", color: "var(--ink-2)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-base)", cursor: "pointer" }}>
            {item.kind === "tool" ? "Integrates via Settings" : "Developer setup"}
          </button>
        )}
        {(item.kind === "skill" || item.kind === "plugin") && (
          <button type="button" onClick={onAssign} style={{
            width: "100%", marginTop: "var(--s-2)", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
            padding: "7px 12px", borderRadius: "var(--r-control)", border: "0.5px solid var(--border)", background: "transparent",
            color: "var(--ink-2)", fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: "var(--text-sm)", cursor: "pointer",
          }}>
            <IconUsers size={14} stroke={1.7} /> Assign to agents
          </button>
        )}
        {result && <InstallResultLine result={result} />}
      </div>
    </div>
  );
}

function InstallResultLine({ result }: { result: InstallResult }) {
  if (result.ok && result.counts) {
    const { installed, blocked, failed } = result.counts;
    return (
      <div style={{ marginTop: "var(--s-2)", fontSize: "var(--text-sm)", color: "var(--success)", display: "flex", alignItems: "center", gap: 5 }}>
        <IconCheck size={13} stroke={2.2} /> Added {installed} {installed === 1 ? "item" : "items"}
        {blocked > 0 && <span style={{ color: "var(--warning)" }}>, {blocked} blocked</span>}
        {failed > 0 && <span style={{ color: "var(--ink-3)" }}>, {failed} skipped</span>}
      </div>
    );
  }
  const msg = result.message
    || (result.reason === "no_packs_found" ? "No installable packs found in this source."
      : result.reason === "download_failed" ? "Could not download from the source."
      : result.reason === "network_error" ? "Network error. Is Vance Core running?"
      : "Could not add this item.");
  return (
    <div style={{ marginTop: "var(--s-2)", fontSize: "var(--text-sm)", color: "var(--ink-3)", display: "flex", alignItems: "flex-start", gap: 5 }}>
      <IconAlertTriangle size={13} stroke={1.8} style={{ flex: "none", marginTop: 1 }} /> {msg}
    </div>
  );
}

export default MarketplaceView;
