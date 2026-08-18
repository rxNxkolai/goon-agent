/**
 * Vance v3 — Work view ("a calm work ledger").
 *
 * Filters: All / Active / Done / Failed (a .v-segmented control) plus a live
 * text filter. Each task is a clean row with a clear status; clicking it opens
 * the TaskDetailDrawer — a DOCUMENT-style receipt (verdict, cost ledger,
 * approvals, privacy, draft, timeline) built from the real useTaskReceipt +
 * useTaskTimeline hooks. Raw provider/tool/route detail is hidden in Simple and
 * revealed in Dev. Real receipt data + links preserved; no fake state.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTasksV2, type TaskV2, type TaskState } from "../../hooks/useTasksV2";
import { ScrollArea } from "../ui/ScrollArea";
import { ModeSwitch } from "../ui/ModeSwitch";
import { TaskDetailDrawer } from "./TaskDetailDrawer";
import { ReceiptHero } from "../receipts/ReceiptHero";
import { IconX, IconRefresh, IconTrash, IconSearch, IconFileText } from "@tabler/icons-react";
import { UI_EVENTS, consumePendingReceiptTask, toast } from "../../lib/uiEvents";

// Frontend states a retry can re-dispatch from (failed, cancelled, and
// interrupted which maps to "blocked"). The backend is the authority and
// refuses anything else with a 409, so a stray offer is still safe.
const RETRYABLE = new Set<TaskState>(["failed", "cancelled", "blocked"]);

type Tab = "all" | "active" | "done" | "failed";

const ACTIVE_SET: TaskState[] = ["pending", "running", "waiting_input", "waiting_approval", "blocked"];
// Tasks whose state carries a viewable receipt (the drawer can open).
const FINISHED_SET: TaskState[] = ["completed", "failed", "cancelled", "deferred"];

export function TasksView() {
  const { tasks, loading, error, refresh, cancelTask, retryTask, dismissTask, activeCount, failedCount } = useTasksV2();
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [heroId, setHeroId] = useState<string | null>(null);

  // Home's Enter-opens-receipt lands here: consume an intent that predates
  // this mount, then follow live requests while mounted (brief Phase 4).
  useEffect(() => {
    const pending = consumePendingReceiptTask();
    if (pending) setOpenId(pending);
    const onOpen = (e: Event) => {
      const taskId = (e as CustomEvent<{ taskId?: string }>).detail?.taskId;
      if (taskId) { setOpenId(taskId); consumePendingReceiptTask(); }
    };
    window.addEventListener(UI_EVENTS.openReceipt, onOpen);
    return () => window.removeEventListener(UI_EVENTS.openReceipt, onOpen);
  }, []);

  const byTab = useMemo(() => {
    switch (tab) {
      case "active": return tasks.filter((t) => ACTIVE_SET.includes(t.state));
      case "done":   return tasks.filter((t) => t.state === "completed");
      case "failed": return tasks.filter((t) => t.state === "failed");
      default:       return tasks;
    }
  }, [tasks, tab]);

  // Client-side text filter — title match, case-insensitive, trimmed.
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? byTab.filter((t) => t.title.toLowerCase().includes(q)) : byTab),
    [byTab, q],
  );

  const stats = useMemo(() => {
    const today = tasks.filter((t) => new Date(t.created_at).toDateString() === new Date().toDateString()).length;
    const completed = tasks.filter((t) => t.state === "completed").length;
    const rate = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;
    return { today, total: tasks.length, rate };
  }, [tasks]);

  // The task whose drawer is open (resolved live so it tracks polling updates).
  const openTask = useMemo(() => tasks.find((t) => t.id === openId) ?? null, [tasks, openId]);
  // If the open task disappears (dismissed elsewhere), close the drawer.
  useEffect(() => {
    if (openId && !openTask) setOpenId(null);
  }, [openId, openTask]);

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: "all",    label: "All" },
    { id: "active", label: "Active", badge: activeCount },
    { id: "done",   label: "Done" },
    { id: "failed", label: "Failed", badge: failedCount },
  ];

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <TasksStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>
        <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, marginBottom: 24 }}>
          <div>
            <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 34, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>Work</h1>
            <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "8px 0 0", fontFamily: "var(--font-ui)" }}>
              Everything Vance has done, with receipts. {stats.total > 0 && <span>{stats.today} today · {stats.rate}% completed.</span>}
            </p>
          </div>
          <ModeSwitch />
        </header>

        {/* Filter bar — segmented tabs + live text filter, unified. */}
        <div className="v-work-filters">
          <div className="v-segmented" role="tablist" aria-label="Filter work">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? "active" : undefined}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {typeof t.badge === "number" && t.badge > 0 && (
                  <span className="v-seg-badge">{t.badge}</span>
                )}
              </button>
            ))}
          </div>

          <label className="v-work-search">
            <IconSearch size={14} stroke={1.7} className="v-work-search-icon" aria-hidden />
            <input
              className="v-input v-focus"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by title"
              aria-label="Filter work by title"
              spellCheck={false}
            />
            {query && (
              <button
                className="v-icon-btn sm v-focus v-work-search-clear v-tip"
                data-tip="Clear filter"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
              >
                <span className="v-icon-glyph"><IconX size={13} stroke={1.7} /></span>
              </button>
            )}
          </label>
        </div>

        {error && (
          <div style={{ padding: 16, background: "color-mix(in srgb, var(--error) 6%, var(--surface))", border: "0.5px solid color-mix(in srgb, var(--error) 38%, transparent)", borderRadius: "var(--r-control)", color: "var(--ink-2)", fontSize: 13, marginBottom: 16, fontFamily: "var(--font-ui)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span>Couldn't load your tasks. Vance may still be starting, give it a few seconds and retry.</span>
            <button onClick={() => void refresh()} className="v-btn v-btn--ghost v-btn--sm v-focus">Retry</button>
          </div>
        )}

        <div key={tab} className="vance-tab-content">
          {loading && tasks.length === 0 ? (
            <TaskSkeleton />
          ) : filtered.length === 0 ? (
            <EmptyTab
              title={q
                ? "No matches"
                : tab === "all" ? "No work yet" : `Nothing ${tab === "active" ? "running" : tab}`}
              body={q
                ? `Nothing here matches “${query.trim()}”. Clear the filter to see everything.`
                : tab === "all"
                ? "Ask Vance something from Home and it shows up here, with a receipt for everything it does."
                : tab === "active" ? "When Vance is mid-task, you'll watch it here in real time."
                : tab === "done" ? "Completed work, with its proof, will collect here."
                : "Failed runs land here so you can see what stopped and retry."}
            />
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {filtered.map((t, i) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  index={i}
                  isOpen={t.id === openId}
                  onOpen={() => setOpenId(t.id)}
                  onFullReceipt={() => setHeroId(t.id)}
                  onCancel={() => void cancelTask(t.id)}
                  onRetry={() => void retryTask(t.id)}
                  onDismiss={() => void dismissTask(t.id)}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {openTask && (
        <TaskDetailDrawer
          task={openTask}
          // Run again re-dispatches (a NEW task); switch the drawer to it so
          // the user follows the fresh run. Offered on any terminal state a
          // retry can restart, not just "failed".
          onRunAgain={RETRYABLE.has(openTask.state)
            ? async () => {
                const newId = await retryTask(openTask.id);
                if (newId) { setOpenId(newId); toast("Re-dispatched. Following the new run."); }
                else toast("Could not re-dispatch this task.", { type: "error" });
              }
            : undefined}
          onClose={() => setOpenId(null)}
        />
      )}

      {heroId && (
        <div
          onClick={() => setHeroId(null)}
          style={{ position: "fixed", inset: 0, zIndex: 200, background: "color-mix(in srgb, var(--ink) 38%, transparent)", backdropFilter: "blur(var(--glass-blur))", WebkitBackdropFilter: "blur(var(--glass-blur))", overflowY: "auto", display: "flex", justifyContent: "center", padding: "40px 20px" }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "var(--content-default)" }}>
            <ReceiptHero taskId={heroId} onClose={() => setHeroId(null)} />
          </div>
        </div>
      )}
    </ScrollArea>
  );
}

/* ── component-local interaction layer (scoped; index.css is locked) ─────── */
function TasksStyles() {
  return (
    <style>{`
      .v-work-filters {
        display: flex; align-items: center; justify-content: space-between;
        gap: 14px; flex-wrap: wrap; margin-bottom: 20px;
      }
      .v-seg-badge {
        margin-left: 6px; font-family: var(--font-mono); font-size: 9.5px;
        padding: 1px 6px; border-radius: 999px; background: var(--bg-3); color: var(--ink-2);
        font-variant-numeric: tabular-nums;
      }
      .v-segmented button.active .v-seg-badge { background: var(--bg-2); }

      .v-work-search { position: relative; display: inline-flex; align-items: center; min-width: 220px; flex: 0 1 280px; }
      .v-work-search-icon {
        position: absolute; left: 11px; color: var(--ink-3); pointer-events: none;
        transition: color var(--dur-1) var(--ease);
      }
      .v-work-search:focus-within .v-work-search-icon { color: var(--ink-2); }
      .v-work-search .v-input { padding-left: 32px; padding-right: 32px; font-size: 12.5px; }
      .v-work-search-clear { position: absolute; right: 5px; }

      .v-task-row { transition: border-color var(--dur-1) var(--ease), box-shadow var(--dur-2) var(--ease), transform var(--dur-1) var(--ease); }
      .v-task-row.is-open { box-shadow: var(--shadow-1); border-color: var(--border-2); }
      .v-task-row-core { transition: background var(--dur-1) var(--ease); }
      .v-task-row .hover-reveal { opacity: 0; transition: opacity var(--dur-1) var(--ease); }
      .v-task-row:hover .hover-reveal,
      .v-task-row:focus-within .hover-reveal { opacity: 1; }
      .v-skel-bar { background: var(--bg-2); border-radius: 6px; }
    `}</style>
  );
}

function TaskRow({ task, index, isOpen, onOpen, onFullReceipt, onCancel, onRetry, onDismiss }: {
  task: TaskV2; index: number; isOpen: boolean; onOpen: () => void; onFullReceipt: () => void;
  onCancel: () => void; onRetry: () => void; onDismiss: () => void;
}) {
  const isActive = ACTIVE_SET.includes(task.state);
  const openable = FINISHED_SET.includes(task.state);

  return (
    <li
      className={`v-card v-task-row v-rise-sm${isOpen ? " is-open" : ""}`}
      style={{ display: "flex", flexDirection: "column", overflow: "hidden", animationDelay: `${Math.min(index, 8) * 28}ms` }}
    >
      <div
        role={openable ? "button" : undefined}
        tabIndex={openable ? 0 : undefined}
        onClick={openable ? onOpen : undefined}
        onKeyDown={openable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } } : undefined}
        aria-haspopup={openable ? "dialog" : undefined}
        className={openable ? "v-card-pressable v-focus v-task-row-core" : "v-task-row-core"}
        style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: "var(--r-card)", cursor: openable ? "pointer" : "default" }}
      >
        <StatusPill state={task.state} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{task.title}</div>
          <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 3, fontFamily: "var(--font-mono)", letterSpacing: "0.02em" }}>
            {new Date(task.updated_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            {openable && <span style={{ marginLeft: 8, color: "var(--ink-4)" }}>view receipt</span>}
          </div>
        </div>
        {openable && <OpenGlyph />}
        <div className="hover-reveal" style={{ display: "flex", gap: 2 }} onClick={(e) => e.stopPropagation()}>
          {openable && <IconAction tip="Full receipt" icon={<IconFileText size={14} stroke={1.6} />} onClick={onFullReceipt} />}
          {isActive && <IconAction tip="Cancel task" icon={<IconX size={14} stroke={1.6} />} onClick={onCancel} />}
          {task.state === "failed" && <IconAction tip="Retry task" icon={<IconRefresh size={14} stroke={1.6} />} onClick={onRetry} />}
          <IconAction tip="Dismiss task" icon={<IconTrash size={14} stroke={1.5} />} onClick={onDismiss} />
        </div>
      </div>
    </li>
  );
}

// A chevron-into-panel affordance: signals "this opens a detail surface".
function OpenGlyph() {
  return (
    <span aria-hidden style={{ color: "var(--ink-4)", display: "inline-flex" }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </span>
  );
}

function StatusPill({ state }: { state: TaskState }) {
  const cfg = stateConfig(state);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", fontFamily: "var(--font-ui)", fontSize: 11, fontWeight: 500, background: cfg.bg, color: cfg.fg, border: cfg.border ?? "none", borderRadius: 7, whiteSpace: "nowrap", minWidth: 76, justifyContent: "center" }}>
      {cfg.dot && (
        <span style={{ width: 5, height: 5, borderRadius: "50%", background: cfg.fg, animation: cfg.animated ? "ghostPulse 1.5s ease-in-out infinite" : undefined }} />
      )}
      <span className={cfg.animated ? "vance-dots" : undefined}>{cfg.label}</span>
    </span>
  );
}

function stateConfig(state: TaskState): { label: string; bg: string; fg: string; dot: boolean; animated: boolean; border?: string } {
  switch (state) {
    case "running":          return { label: "Active",    bg: "var(--bg-3)",        fg: "var(--ink)",            dot: true,  animated: true,  border: "0.5px solid var(--border-2)" };
    case "pending":          return { label: "Queued",    bg: "var(--bg-3)",        fg: "var(--ink-2)",          dot: true,  animated: false, border: "0.5px solid var(--border)" };
    case "waiting_input":    return { label: "Waiting",   bg: "var(--approval-bg)", fg: "var(--approval-ink-2)", dot: true,  animated: false, border: "0.5px solid var(--approval-border)" };
    case "waiting_approval": return { label: "Approval",  bg: "var(--approval-bg)", fg: "var(--approval-ink-2)", dot: true,  animated: true,  border: "0.5px solid var(--approval-border)" };
    case "blocked":          return { label: "Paused",    bg: "var(--bg-3)",        fg: "var(--ink-3)",          dot: false, animated: false, border: "0.5px solid var(--border)" };
    case "completed":        return { label: "Done",      bg: "var(--success-bg)",  fg: "var(--success)",        dot: false, animated: false, border: "0.5px solid color-mix(in srgb, var(--success) 24%, transparent)" };
    case "failed":           return { label: "Failed",    bg: "var(--bg-3)",        fg: "var(--ink-2)",          dot: false, animated: false, border: "0.5px solid var(--border-2)" };
    case "cancelled":        return { label: "Cancelled", bg: "var(--bg-3)",        fg: "var(--ink-3)",          dot: false, animated: false, border: "0.5px solid var(--border)" };
    case "deferred":         return { label: "Deferred",  bg: "var(--bg-3)",        fg: "var(--ink-3)",          dot: false, animated: false, border: "0.5px solid var(--border)" };
  }
}

function IconAction({ icon, tip, onClick }: { icon: ReactNode; tip: string; onClick: () => void }) {
  return (
    <button className="v-icon-btn sm v-focus v-tip" data-tip={tip} aria-label={tip} onClick={onClick}>
      <span className="v-icon-glyph">{icon}</span>
    </button>
  );
}

function EmptyTab({ title, body }: { title: string; body: string }) {
  return (
    <div className="v-empty v-rise" style={{ border: "0.5px dashed var(--border)", borderRadius: "var(--r-card)", background: "var(--surface)" }}>
      <div className="v-empty-title">{title}</div>
      {body && <div className="v-empty-body">{body}</div>}
    </div>
  );
}

/* ── skeletons (honest loading state, not "Loading work…") ───────────────── */

function TaskSkeleton() {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }} aria-busy="true" aria-label="Loading work">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="v-card v-shimmer" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", opacity: 1 - i * 0.16 }}>
          <span className="v-skel-bar" style={{ width: 76, height: 22, borderRadius: 7, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 7 }}>
            <span className="v-skel-bar" style={{ width: `${60 - i * 8}%`, height: 11 }} />
            <span className="v-skel-bar" style={{ width: 84, height: 8 }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
