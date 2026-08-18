/**
 * MemoryInboxView — warm, editable memory cards.
 *
 * Upgrades over previous version:
 *  - Source chips (chat / receipt / task / user) on every card
 *  - Privacy badge for private-scoped memories
 *  - Inline edit with textarea (existing approve/deny kept)
 *  - Pin action on learned-panel cards
 *  - Archive slide-out animation (slideOut keyframe)
 *  - Subtle confidence dot (derived from source provenance)
 *  - Designed empty state with VMark
 *  - Search highlight across both panels
 *  - Filter pills: Pinned / Private / Stale
 *
 * Uses ONLY tokens defined in src/index.css.
 * No new backend routes — all fetches reuse existing endpoints.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, CSSProperties } from "react";
import { ScrollArea } from "../ui/ScrollArea";
import { useMemoryInbox } from "../../hooks/useMemoryInbox";
import type { MemoryItem, MemoryStatus } from "../../hooks/useMemoryInbox";
import { useVanceMode } from "../../hooks/useVanceMode";
import { ModeSwitch } from "../ui/ModeSwitch";
import { VMark } from "../ui/VMark";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { supabase } from "../../supabase";
import {
  IconPin,
  IconPinFilled,
  IconInbox,
  IconSearch,
  IconLock,
  IconArchive,
  IconEdit,
  IconX,
  IconCheck,
  IconMessage,
  IconReceipt,
  IconUser,
  IconBolt,
} from "@tabler/icons-react";

/* ─── types ──────────────────────────────────────────────────────────────── */

interface MemoryStoreStatus {
  backend?: string;
  recall_enabled?: boolean;
  count?: number;
  durable?: boolean;
}

interface LearnedMemory {
  id: string;
  content: string;
  pinned: boolean;
  status: string;
  scope?: string;
  source?: {
    task_id?: string | null;
    receipt_id?: string | null;
    origin?: string | null;
    known?: boolean;
  };
}

type FilterPill = "all" | "pinned" | "private" | "stale";

type SourceKind = "chat" | "receipt" | "task" | "user";

/* ─── helpers ────────────────────────────────────────────────────────────── */

async function memHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) h.Authorization = `Bearer ${data.session.access_token}`;
  } catch { /* anon */ }
  return h;
}

function deriveSourceKind(m: LearnedMemory | MemoryItem): SourceKind {
  if ("origin" in m && m.origin) {
    const o = m.origin.toLowerCase();
    if (o.includes("chat") || o.includes("message")) return "chat";
    if (o.includes("receipt")) return "receipt";
    if (o.includes("task")) return "task";
    if (o.includes("user")) return "user";
  }
  if ("source" in m && typeof m.source === "object" && m.source) {
    const s = m.source as { task_id?: string | null; receipt_id?: string | null; origin?: string | null };
    if (s.receipt_id) return "receipt";
    if (s.task_id) return "task";
    if (s.origin) {
      const o = s.origin.toLowerCase();
      if (o.includes("chat")) return "chat";
      if (o.includes("user")) return "user";
    }
  }
  if ("taskId" in m && m.taskId) return "task";
  if ("receiptAvailable" in m && m.receiptAvailable) return "receipt";
  const src = typeof m.source === "string" ? m.source : "";
  if (src.includes("chat")) return "chat";
  if (src.includes("receipt")) return "receipt";
  if (src.includes("task")) return "task";
  return "user";
}

function sourceLabel(kind: SourceKind, showDetail: boolean, item?: LearnedMemory | MemoryItem): string {
  if (!showDetail) {
    if (kind === "chat") return "chat";
    if (kind === "receipt") return "receipt";
    if (kind === "task") return "task";
    return "user";
  }
  if (item && "taskId" in item && item.taskId) return `task ${String(item.taskId).slice(0, 10)}`;
  return kind;
}

function isPrivate(m: LearnedMemory | MemoryItem): boolean {
  const scope = ("scope" in m ? m.scope : "") ?? "";
  return scope === "private" || scope === "personal";
}

/** Confidence: high if task+receipt linked, medium if only one, low if neither */
function confidenceLevel(m: LearnedMemory | MemoryItem): "high" | "medium" | "low" {
  const hasTask = "taskId" in m ? !!m.taskId : !!(m.source as { task_id?: string | null } | null | undefined)?.task_id;
  const hasReceipt = "receiptAvailable" in m
    ? !!m.receiptAvailable
    : !!(m.source as { receipt_id?: string | null } | null | undefined)?.receipt_id;
  if (hasTask && hasReceipt) return "high";
  if (hasTask || hasReceipt) return "medium";
  return "low";
}

/** Highlight matching substring with a <mark>-like span */
function highlight(text: string, query: string): ReactNode {
  if (!query.trim()) return text;
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
  const parts = text.split(re);
  return parts.map((part, i) =>
    re.test(part)
      ? <mark key={i} style={{ background: "color-mix(in srgb, var(--approval) 22%, transparent)", color: "var(--ink)", borderRadius: 2, padding: "0 1px" }}>{part}</mark>
      : part
  );
}

const STATUS_LABELS: Record<MemoryStatus, string> = {
  pending: "Pending",
  approved: "Kept",
  rejected: "Forgotten",
  expired: "Expired",
};

/* ─── Source chip ─────────────────────────────────────────────────────────── */

const SOURCE_CHIP_ICONS: Record<SourceKind, ReactElement> = {
  chat: <IconMessage size={10} stroke={1.8} />,
  receipt: <IconReceipt size={10} stroke={1.8} />,
  task: <IconBolt size={10} stroke={1.8} />,
  user: <IconUser size={10} stroke={1.8} />,
};

function SourceChip({ kind, label }: { kind: SourceKind; label: string }): ReactElement {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: "2px 7px",
      borderRadius: 999,
      background: "var(--bg-2)",
      border: "0.5px solid var(--border)",
      fontFamily: "var(--font-mono)",
      fontSize: 9.5,
      letterSpacing: "0.07em",
      color: "var(--ink-3)",
      userSelect: "none",
    }}>
      {SOURCE_CHIP_ICONS[kind]}
      {label}
    </span>
  );
}

/* ─── Privacy badge ───────────────────────────────────────────────────────── */

function PrivacyBadge(): ReactElement {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: "2px 7px",
      borderRadius: 999,
      background: "color-mix(in srgb, var(--ink) 5%, transparent)",
      border: "0.5px solid var(--border-2)",
      fontFamily: "var(--font-mono)",
      fontSize: 9.5,
      letterSpacing: "0.07em",
      color: "var(--ink-3)",
      userSelect: "none",
    }}>
      <IconLock size={9} stroke={2} />
      private
    </span>
  );
}

/* ─── Confidence dot ──────────────────────────────────────────────────────── */

function ConfidenceDot({ level }: { level: "high" | "medium" | "low" }): ReactElement {
  const colors: Record<typeof level, string> = {
    high: "var(--success)",
    medium: "var(--approval)",
    low: "var(--ink-4)",
  };
  const titles: Record<typeof level, string> = {
    high: "High confidence: task and receipt linked",
    medium: "Medium confidence: one source linked",
    low: "Low confidence: no source linked",
  };
  return (
    <span
      aria-label={titles[level]}
      title={titles[level]}
      style={{
        display: "inline-block",
        width: 7,
        height: 7,
        borderRadius: "50%",
        background: colors[level],
        flexShrink: 0,
        opacity: level === "low" ? 0.35 : 0.8,
      }}
    />
  );
}

/* ─── Recall line ─────────────────────────────────────────────────────────── */

function RecallLine({ showDetail }: { showDetail: boolean }): ReactElement | null {
  const [st, setSt] = useState<MemoryStoreStatus | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`${BACKEND_BASE_URL}/api/v3/memory/store/status`, {
          headers: await memHeaders(),
        });
        if (alive && res.ok) setSt((await res.json()) as MemoryStoreStatus);
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, []);

  if (!st) return null;
  const on = !!st.recall_enabled;
  const count = st.count ?? 0;

  return (
    <div className="v-card" style={{ marginBottom: 24, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>
          {count} thing{count === 1 ? "" : "s"} remembered{" · "}recall is {on ? "on" : "off"}
        </div>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", marginTop: 3, lineHeight: 1.5 }}>
          {on
            ? "Vance surfaces these when relevant and shows them in receipts, never silently."
            : "Vance keeps these but won't surface them automatically yet."}
          {showDetail && (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)" }}>
              {` · ${st.backend ?? ""}${on ? "" : " · VANCE_MEMORY_RECALL_ENABLED=1"}`}
            </span>
          )}
        </div>
      </div>
      <span
        aria-hidden
        style={{
          width: 8, height: 8, borderRadius: "50%",
          background: on ? "var(--ink)" : "transparent",
          border: on ? "none" : "1px solid var(--ink-4)",
          flexShrink: 0,
        }}
      />
    </div>
  );
}

/* ─── Learned panel (with search + filter + archive + inline edit) ────────── */

function LearnedPanel({ showDetail, searchQuery, activeFilter }: {
  showDetail: boolean;
  searchQuery: string;
  activeFilter: FilterPill;
}): ReactElement | null {
  const [items, setItems] = useState<LearnedMemory[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const load = async () => {
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/memory/search?scope=active&limit=50`, {
        headers: await memHeaders(),
      });
      if (res.ok) setItems(((await res.json()).results ?? []) as LearnedMemory[]);
    } catch { /* ignore */ }
  };

  useEffect(() => { void load(); }, []);

  const togglePin = async (m: LearnedMemory) => {
    try {
      await fetch(`${BACKEND_BASE_URL}/api/v3/memory/${encodeURIComponent(m.id)}/pin`, {
        method: "POST",
        headers: await memHeaders(),
        body: JSON.stringify({ pinned: !m.pinned }),
      });
      void load();
    } catch { /* ignore */ }
  };

  const beginEdit = (m: LearnedMemory) => { setEditingId(m.id); setDraft(m.content); };
  const cancelEdit = () => { setEditingId(null); setDraft(""); };
  const commitEdit = async (m: LearnedMemory) => {
    if (!draft.trim()) return;
    try {
      await fetch(`${BACKEND_BASE_URL}/api/v3/memory/${encodeURIComponent(m.id)}`, {
        method: "PATCH",
        headers: await memHeaders(),
        body: JSON.stringify({ content: draft }),
      });
    } catch { /* ignore */ }
    setEditingId(null); setDraft("");
    void load();
  };

  const archive = async (m: LearnedMemory) => {
    setArchiving((prev) => new Set(prev).add(m.id));
    await new Promise((r) => setTimeout(r, 320)); // let animation play
    try {
      await fetch(`${BACKEND_BASE_URL}/api/v3/memory/${encodeURIComponent(m.id)}/archive`, {
        method: "POST",
        headers: await memHeaders(),
        body: "{}",
      });
    } catch { /* ignore */ }
    setItems((prev) => prev?.filter((x) => x.id !== m.id) ?? prev);
    setArchiving((prev) => { const n = new Set(prev); n.delete(m.id); return n; });
  };

  const curate = async () => {
    setBusy(true);
    try {
      await fetch(`${BACKEND_BASE_URL}/api/v3/memory/curate`, {
        method: "POST",
        headers: await memHeaders(),
        body: "{}",
      });
      await load();
    } catch { /* ignore */ } finally { setBusy(false); }
  };

  if (!items) return null;

  let filtered = items;

  // Filter pills
  if (activeFilter === "pinned") filtered = filtered.filter((m) => m.pinned);
  if (activeFilter === "private") filtered = filtered.filter((m) => isPrivate(m));
  if (activeFilter === "stale") filtered = filtered.filter((m) => !m.pinned && m.status !== "active");

  // Search
  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    filtered = filtered.filter((m) => m.content.toLowerCase().includes(q));
  }

  if (items.length === 0) return null;

  return (
    <section style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", margin: "0 2px 10px" }}>
        <span className="v-nav-section" style={{ padding: 0 }}>
          What Vance has learned{filtered.length !== items.length ? ` (${filtered.length} of ${items.length})` : ` · ${items.length}`}
        </span>
        <button onClick={() => void curate()} disabled={busy} className="v-btn-ghost" style={{ height: 26, padding: "0 10px", fontSize: 11 }}>
          {busy ? "Tidying…" : "Tidy up"}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div style={{ padding: "24px 16px", textAlign: "center", fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-4)" }}>
          No learned memories match this filter.
        </div>
      ) : (
        <div className="v-card">
          {filtered.map((m, idx) => {
            const kind = deriveSourceKind(m);
            const conf = confidenceLevel(m);
            const priv = isPrivate(m);
            const label = sourceLabel(kind, showDetail, m);
            const isArchiving = archiving.has(m.id);
            const isEditing = editingId === m.id;

            return (
              <div
                key={m.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  padding: "12px 14px",
                  borderBottom: idx === filtered.length - 1 ? "none" : "0.5px solid var(--border)",
                  transition: "opacity 300ms var(--ease), transform 300ms var(--ease-snap)",
                  opacity: isArchiving ? 0 : 1,
                  transform: isArchiving ? "translateX(18px)" : "none",
                  pointerEvents: isArchiving ? "none" : undefined,
                } as CSSProperties}
              >
                {/* Top row: chips + conf dot + pin */}
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <SourceChip kind={kind} label={label} />
                  {priv && <PrivacyBadge />}
                  <ConfidenceDot level={conf} />
                  {m.pinned && <IconPinFilled size={11} stroke={1.5} style={{ color: "var(--ink-3)", marginLeft: 2 }} />}
                  <span style={{ flex: 1 }} />
                  {/* Actions: show on hover via CSS hover-reveal pattern */}
                  <span className="hover-reveal" style={{ display: "flex", gap: 2 }}>
                    <button
                      className="v-icon-btn sm"
                      aria-label={m.pinned ? "Unpin memory" : "Pin memory"}
                      title={m.pinned ? "Unpin" : "Pin"}
                      onClick={() => void togglePin(m)}
                    >
                      {m.pinned ? <IconPinFilled size={12} stroke={1.5} /> : <IconPin size={12} stroke={1.5} />}
                    </button>
                    {!isEditing && (
                      <button
                        className="v-icon-btn sm"
                        aria-label="Edit memory"
                        title="Edit"
                        onClick={() => beginEdit(m)}
                      >
                        <IconEdit size={12} stroke={1.5} />
                      </button>
                    )}
                    <button
                      className="v-icon-btn sm"
                      aria-label="Archive memory"
                      title="Archive"
                      onClick={() => void archive(m)}
                    >
                      <IconArchive size={12} stroke={1.5} />
                    </button>
                  </span>
                </div>

                {/* Content: editable or static */}
                {isEditing ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      autoFocus
                      rows={3}
                      style={{
                        width: "100%",
                        padding: "9px 11px",
                        background: "var(--bg-2)",
                        border: "0.5px solid var(--border-2)",
                        borderRadius: "var(--r-control)",
                        color: "var(--ink)",
                        fontFamily: "var(--font-ui)",
                        fontSize: 14,
                        lineHeight: 1.5,
                        resize: "vertical",
                        outline: "none",
                      }}
                    />
                    <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                      <button className="v-btn-ghost" style={{ height: 26, padding: "0 10px", fontSize: 11 }} onClick={cancelEdit}>Cancel</button>
                      <button className="v-btn-primary" style={{ height: 26, padding: "0 10px", fontSize: 11 }} onClick={() => void commitEdit(m)}>Save</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", lineHeight: 1.5 }}>
                    {highlight(m.content, searchQuery)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ─── Filter pills ────────────────────────────────────────────────────────── */

function FilterPills({ active, onChange }: { active: FilterPill; onChange: (f: FilterPill) => void }): ReactElement {
  const pills: { key: FilterPill; label: string }[] = [
    { key: "all", label: "All" },
    { key: "pinned", label: "Pinned" },
    { key: "private", label: "Private" },
    { key: "stale", label: "Stale" },
  ];
  return (
    <div className="v-segmented" style={{ borderRadius: 999, marginBottom: 16 }}>
      {pills.map(({ key, label }) => (
        <button
          key={key}
          className={active === key ? "active" : ""}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/* ─── Search bar ──────────────────────────────────────────────────────────── */

function SearchBar({ value, onChange }: { value: string; onChange: (v: string) => void }): ReactElement {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div style={{ position: "relative", marginBottom: 16 }}>
      <IconSearch
        size={13}
        stroke={1.8}
        style={{
          position: "absolute",
          left: 11,
          top: "50%",
          transform: "translateY(-50%)",
          color: "var(--ink-4)",
          pointerEvents: "none",
        }}
      />
      <input
        ref={ref}
        type="search"
        placeholder="Search memories..."
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="v-input"
        style={{ paddingLeft: 32, height: 34, fontSize: 13 }}
        aria-label="Search memories"
      />
      {value && (
        <button
          className="v-icon-btn sm"
          aria-label="Clear search"
          onClick={() => onChange("")}
          style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)" }}
        >
          <IconX size={11} stroke={2} />
        </button>
      )}
    </div>
  );
}

/* ─── Inbox row (pending items) ───────────────────────────────────────────── */

function InboxRow({
  item,
  showDetail,
  searchQuery,
  editing,
  draft,
  onDraft,
  onKeep,
  onEditStart,
  onEditCommit,
  onEditCancel,
  onForget,
  onExpire,
}: {
  item: MemoryItem;
  showDetail: boolean;
  searchQuery: string;
  editing: boolean;
  draft: string;
  onDraft: (v: string) => void;
  onKeep: () => void;
  onEditStart: () => void;
  onEditCommit: () => void;
  onEditCancel: () => void;
  onForget: () => void;
  onExpire: () => void;
}): ReactElement {
  const kind = deriveSourceKind(item);
  const label = sourceLabel(kind, showDetail, item);
  const conf = confidenceLevel(item);
  const priv = isPrivate(item);

  return (
    <article className="v-card v-approval" style={{ padding: "16px 18px" }}>
      {/* Meta row */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
        <SourceChip kind={kind} label={label} />
        {priv && <PrivacyBadge />}
        <ConfidenceDot level={conf} />
        <span style={{ flex: 1 }} />
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)" }}>
          {new Date(item.proposedAt).toLocaleString()}
        </span>
      </div>

      {/* Content */}
      {editing ? (
        <textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          autoFocus
          rows={3}
          style={{
            width: "100%",
            padding: "10px 12px",
            background: "var(--approval-bg)",
            border: "0.5px solid var(--approval-border)",
            borderRadius: "var(--r-control)",
            color: "var(--ink)",
            fontFamily: "var(--font-display)",
            fontWeight: 300,
            fontSize: 17,
            lineHeight: 1.4,
            resize: "vertical",
            outline: "none",
          }}
        />
      ) : (
        <p style={{
          margin: 0,
          fontFamily: "var(--font-display)",
          fontWeight: 300,
          fontSize: 19,
          lineHeight: 1.4,
          color: "var(--ink)",
          letterSpacing: "-0.005em",
        }}>
          {highlight(item.summary, searchQuery)}
        </p>
      )}

      {/* Actions */}
      <div style={{ display: "flex", gap: 6, marginTop: 14, justifyContent: "flex-end" }}>
        {editing ? (
          <>
            <ActionButton onClick={onEditCancel}>Cancel</ActionButton>
            <ActionButton onClick={onEditCommit} icon={<IconCheck size={12} stroke={2} />} primary>Save</ActionButton>
          </>
        ) : (
          <>
            <ActionButton onClick={onExpire}>Expire</ActionButton>
            <ActionButton onClick={onForget}>Forget</ActionButton>
            <ActionButton onClick={onEditStart} icon={<IconEdit size={12} stroke={1.8} />}>Edit</ActionButton>
            <ActionButton onClick={onKeep} primary>Keep</ActionButton>
          </>
        )}
      </div>
    </article>
  );
}

function ActionButton({ children, onClick, primary, icon }: { children: ReactNode; onClick: () => void; primary?: boolean; icon?: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={primary ? "v-btn-primary" : "v-btn-ghost"}
      style={{ height: 28, padding: "0 12px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}
    >
      {icon}
      {children}
    </button>
  );
}

/* ─── Section wrapper ─────────────────────────────────────────────────────── */

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", margin: "0 2px 10px" }}>
        <span className="v-nav-section" style={{ padding: 0 }}>{title}</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>{count}</span>
      </div>
      {children}
    </section>
  );
}

/* ─── Empty state ─────────────────────────────────────────────────────────── */

function EmptyState({ title, body, icon }: { title: string; body: string; icon?: boolean }): ReactElement {
  return (
    <div className="v-empty" style={{ border: "0.5px dashed var(--border)", borderRadius: 14, background: "var(--surface)" }}>
      {icon
        ? <VMark size={30} boxed boxBackground="var(--bg-2)" color="var(--ink-3)" style={{ marginBottom: 4 }} />
        : <IconInbox size={20} stroke={1.3} style={{ color: "var(--ink-4)" }} />
      }
      <div className="v-empty-title">{title}</div>
      <div className="v-empty-body">{body}</div>
    </div>
  );
}

/* ─── Main view ───────────────────────────────────────────────────────────── */

export function MemoryInboxView(): ReactElement {
  const inbox = useMemoryInbox();
  const { showDetail } = useVanceMode();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftSummary, setDraftSummary] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterPill>("all");

  const pendingItems = inbox.items.filter((i) => i.status === "pending");
  const otherItems = inbox.items.filter((i) => i.status !== "pending");

  // Apply search to inbox items
  const filteredPending = searchQuery.trim()
    ? pendingItems.filter((i) => i.summary.toLowerCase().includes(searchQuery.toLowerCase()))
    : pendingItems;

  const filteredOther = searchQuery.trim()
    ? otherItems.filter((i) => i.summary.toLowerCase().includes(searchQuery.toLowerCase()))
    : otherItems;

  const beginEdit = (it: MemoryItem) => { setEditingId(it.id); setDraftSummary(it.summary); };
  const commitEdit = async () => {
    if (!editingId) return;
    await inbox.act(editingId, "edit", { summary: draftSummary });
    setEditingId(null); setDraftSummary("");
  };

  const nothingYet = !inbox.pendingEndpoint && !inbox.error && inbox.items.length === 0;

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <div style={{ maxWidth: "var(--content-narrow)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 10 }}>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase", color: "var(--ink-3)" }}>Memory</div>
            <ModeSwitch />
          </div>
          <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 34, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>
            What Vance remembers about you.
          </h1>
          <p style={{ marginTop: 10, fontSize: 14, color: "var(--ink-2)", maxWidth: 560 }}>
            You approve every memory. Keep what's useful, forget the rest. Nothing is saved without you.
          </p>
        </header>

        {/* Recall status */}
        <RecallLine showDetail={showDetail} />

        {/* Search + filter row */}
        <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
          <SearchBar value={searchQuery} onChange={setSearchQuery} />
          <FilterPills active={activeFilter} onChange={setActiveFilter} />
        </div>

        {/* Learned panel */}
        <LearnedPanel showDetail={showDetail} searchQuery={searchQuery} activeFilter={activeFilter} />

        {/* Inbox states */}
        {inbox.pendingEndpoint && (
          <EmptyState
            icon
            title="Memory review isn't live yet"
            body="When Vance proposes something to remember, it'll wait here for your approval. Nothing is ever saved on its own."
          />
        )}
        {!inbox.pendingEndpoint && inbox.error && (
          <EmptyState title="Couldn't reach memory" body="Vance runs on your machine and may still be starting. Give it a few seconds and retry, or restart Vance." />
        )}
        {nothingYet && (
          <EmptyState
            icon
            title="Nothing to review"
            body="Vance hasn't asked to remember anything new. Tell it to 'remember' something and it'll show up here for your approval."
          />
        )}

        {/* Pending (to review) */}
        {filteredPending.length > 0 && (
          <Section title="To review" count={filteredPending.length}>
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
              {filteredPending.map((it) => (
                <li key={it.id}>
                  <InboxRow
                    item={it}
                    showDetail={showDetail}
                    searchQuery={searchQuery}
                    editing={editingId === it.id}
                    draft={editingId === it.id ? draftSummary : it.summary}
                    onDraft={setDraftSummary}
                    onKeep={() => inbox.act(it.id, "keep")}
                    onEditStart={() => beginEdit(it)}
                    onEditCommit={commitEdit}
                    onEditCancel={() => setEditingId(null)}
                    onForget={() => inbox.act(it.id, "forget")}
                    onExpire={() => inbox.act(it.id, "expire")}
                  />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {/* History */}
        {filteredOther.length > 0 && (
          <Section title="History" count={filteredOther.length}>
            <div className="v-card">
              {filteredOther.map((it, idx) => {
                const kind = deriveSourceKind(it);
                const conf = confidenceLevel(it);
                const priv = isPrivate(it);
                return (
                  <div
                    key={it.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "auto 1fr auto auto auto",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 14px",
                      borderBottom: idx === filteredOther.length - 1 ? "none" : "0.5px solid var(--border)",
                    }}
                  >
                    <ConfidenceDot level={conf} />
                    <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {highlight(it.summary, searchQuery)}
                    </span>
                    {priv ? <PrivacyBadge /> : <span />}
                    <SourceChip kind={kind} label={sourceLabel(kind, showDetail, it)} />
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, minWidth: 90 }}>
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)" }}>
                        {new Date(it.proposedAt).toLocaleDateString()}
                      </span>
                      <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)" }}>
                        {STATUS_LABELS[it.status]}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        )}
      </div>
    </ScrollArea>
  );
}
