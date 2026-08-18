/**
 * CommandPalette — upgraded floating HUD (UI revamp 2026-06-15).
 *
 * Mounted once in App.tsx. Opens on UI_EVENTS.commandPalette (dispatched by the
 * global Cmd/Ctrl+K hook in App). Renders a frosted-glass overlay with:
 *
 *   - Slash commands  /research /draft /schedule /clean
 *   - Result grouping: Recent | Navigation | Actions | Settings
 *   - Recent-actions row (last 5 completed tasks from /api/v3/tasks)
 *   - Compact keyboard shortcut hints as keycap badges
 *   - Fuzzy-match highlighting on matched query tokens
 *   - Frosted glass HUD: glass-strong + backdrop-blur, opens scale 0.98->1
 *     using --ease-enter, closes with a fade+scale-down before unmount
 *
 * Props / events contract is UNCHANGED from the previous version:
 *   Props:   { onNavigate: (view: CommandView) => void }
 *   Trigger: window.dispatchEvent(new CustomEvent(UI_EVENTS.commandPalette))
 *
 * No new backend endpoints are invented. Recent tasks use the existing
 * GET /api/v3/tasks?limit=5 endpoint already used by useTasksV2 and
 * WorkspaceView.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  IconSearch,
  IconCornerDownLeft,
  IconClock,
  IconX,
} from "@tabler/icons-react";
import {
  COMMANDS,
  type Command,
  type CommandView,
} from "../../lib/commands";
import { UI_EVENTS } from "../../lib/uiEvents";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import {
  SLASH_COMMANDS,
  SECTION_ORDER,
  highlightSegments,
  type PaletteEntry,
  type PaletteSection,
  type Segment,
} from "./paletteHelpers";

/* ── Types ─────────────────────────────────────────────────────────────────── */

interface Props {
  onNavigate: (view: CommandView) => void;
}

interface RecentTask {
  id: string;
  title: string;
  state: string;
  updated_at: string;
}

/* ── Helpers ────────────────────────────────────────────────────────────────── */

/** Coerce the existing Command registry entry into a PaletteEntry so both live
 *  on the same type inside the palette without altering commands.ts. */
function commandToPaletteEntry(cmd: Command): PaletteEntry {
  const sec = cmd.section as PaletteSection;
  return {
    id: cmd.id,
    title: cmd.title,
    section: sec,
    keywords: cmd.keywords,
    icon: cmd.icon,
    hint: cmd.hint,
    run: cmd.run,
  };
}

/** Highlight matched tokens in a title. Returns an array of span elements. */
function HighlightedTitle({
  title,
  query,
}: {
  title: string;
  query: string;
}) {
  const segments: Segment[] = useMemo(
    () => highlightSegments(title, query),
    [title, query]
  );
  return (
    <>
      {segments.map((s, i) =>
        s.highlight ? (
          <mark
            key={i}
            style={{
              background: "transparent",
              color: "var(--ink)",
              fontWeight: 600,
              textDecoration: "underline",
              textDecorationColor: "var(--ink-3)",
              textUnderlineOffset: "2px",
            }}
          >
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        )
      )}
    </>
  );
}

/** Relative time label, e.g. "2 min ago". */
function relativeTime(isoOrUnix: string | number): string {
  const ms =
    typeof isoOrUnix === "number"
      ? isoOrUnix * 1000
      : new Date(isoOrUnix).getTime();
  if (isNaN(ms)) return "";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/** State dot colour for a task. */
function stateColor(state: string): string {
  if (state === "completed" || state === "succeeded") return "var(--success)";
  if (state === "failed") return "var(--error)";
  return "var(--ink-4)";
}

/* ── Component ──────────────────────────────────────────────────────────────── */

export function CommandPalette({ onNavigate }: Props) {
  const [open, setOpen]           = useState(false);
  const [closing, setClosing]     = useState(false);
  const [query, setQuery]         = useState("");
  const [active, setActive]       = useState(0);
  const [recent, setRecent]       = useState<RecentTask[]>([]);
  const inputRef                  = useRef<HTMLInputElement>(null);
  const listRef                   = useRef<HTMLDivElement>(null);
  const closeTimer                = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ── Open / close ─────────────────────────────────────────────────────────── */

  const triggerClose = useCallback(() => {
    setClosing(true);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 160);
  }, []);

  // Open on the shared event; reset state each time.
  useEffect(() => {
    const onOpen = () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      setClosing(false);
      setQuery("");
      setActive(0);
      setOpen(true);
    };
    window.addEventListener(UI_EVENTS.commandPalette, onOpen as EventListener);
    return () => {
      window.removeEventListener(UI_EVENTS.commandPalette, onOpen as EventListener);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  // Focus the input when the palette appears.
  useEffect(() => {
    if (!open || closing) return;
    const t = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(t);
  }, [open, closing]);

  // Fetch recent tasks once per open (empty query state).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 4_000);
        const res = await fetch(
          `${BACKEND_BASE_URL}/api/v3/tasks?limit=5&status=succeeded,completed,failed`,
          { signal: ctrl.signal }
        );
        clearTimeout(tid);
        if (!res.ok || cancelled) return;
        const body = await res.json() as { tasks?: RecentTask[] } | RecentTask[];
        if (cancelled) return;
        const list: RecentTask[] = Array.isArray(body)
          ? (body as RecentTask[])
          : ((body as { tasks?: RecentTask[] }).tasks ?? []);
        setRecent(list.slice(0, 5));
      } catch {
        /* backend offline — silently skip the recent row */
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  /* ── Result assembly ─────────────────────────────────────────────────────── */

  // Merge registry commands + slash commands into PaletteEntry[].
  const allEntries = useMemo<PaletteEntry[]>(() => {
    const base = COMMANDS.map(commandToPaletteEntry);
    // Insert slash commands after existing Actions entries.
    return [...base, ...SLASH_COMMANDS];
  }, []);

  // Detect slash-mode: if query starts with "/" show only slash commands.
  const slashMode = query.startsWith("/");

  const results = useMemo<PaletteEntry[]>(() => {
    if (slashMode) {
      const q = query.slice(1).toLowerCase().trim();
      return SLASH_COMMANDS.filter((c) => {
        if (!q) return true;
        const hay = `${c.title} ${c.keywords.join(" ")}`.toLowerCase();
        return q.split(/\s+/).every((t) => hay.includes(t));
      });
    }
    // Standard fuzzy filter across all entries.
    const q = query.trim().toLowerCase();
    if (!q) {
      // Empty query: show Navigation + Actions (no Recent — that's the separate row).
      return allEntries.filter((e) => e.section !== "Recent");
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return allEntries.filter((c) => {
      const hay = `${c.title} ${c.keywords.join(" ")} ${c.section}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [query, allEntries, slashMode]);

  // Group into sections.
  const sections = useMemo(() => {
    const groups = new Map<PaletteSection, PaletteEntry[]>();
    for (const c of results) {
      const arr = groups.get(c.section) ?? [];
      arr.push(c);
      groups.set(c.section, arr);
    }
    return SECTION_ORDER.filter((s) => groups.has(s)).map((s) => ({
      section: s,
      items: groups.get(s)!,
    }));
  }, [results]);

  // Show recent row only when query is empty and recent tasks are available.
  const showRecent = !query.trim() && !slashMode && recent.length > 0;

  /* ── Keyboard nav ────────────────────────────────────────────────────────── */

  // Clamp active index when result set changes.
  useEffect(() => {
    if (active > results.length - 1) {
      setActive(Math.max(0, results.length - 1));
    }
  }, [results.length, active]);

  // Scroll active row into view.
  useEffect(() => {
    if (!open || closing || !listRef.current) return;
    const row = listRef.current.querySelector<HTMLElement>(
      `[data-cmd-index="${active}"]`
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [active, open, closing]);

  const choose = useCallback(
    (entry: PaletteEntry) => {
      triggerClose();
      requestAnimationFrame(() => entry.run(onNavigate));
    },
    [triggerClose, onNavigate]
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      triggerClose();
      return;
    }
    if (results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(results.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = results[active];
      if (entry) choose(entry);
    }
  };

  if (!open) return null;

  const flatIndex = (entry: PaletteEntry) => results.indexOf(entry);

  /* ── Styles ─────────────────────────────────────────────────────────────── */

  const paletteStyle: CSSProperties = {
    position: "fixed",
    left: "50%",
    top: "16vh",
    transform: "translateX(-50%)",
    width: "min(660px, calc(100vw - 48px))",
    zIndex: 61,
    background: "var(--glass-strong, rgba(255,255,255,0.82))",
    backdropFilter: `blur(var(--glass-blur, 22px)) saturate(var(--glass-sat, 1.6))`,
    WebkitBackdropFilter: `blur(var(--glass-blur, 22px)) saturate(var(--glass-sat, 1.6))`,
    border: "0.5px solid var(--glass-border, var(--border-2))",
    borderRadius: "var(--r-overlay, 16px)",
    boxShadow: "var(--shadow-pop), inset 0 1px 0 var(--glass-hi, rgba(255,255,255,0.7))",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    animation: closing
      ? "vPaletteOut 160ms var(--ease-snap, cubic-bezier(0.2,0,0,1)) both"
      : "vPaletteEnter 220ms var(--ease-enter, cubic-bezier(0.16,1,0.3,1)) both",
  };

  /* ── Render ─────────────────────────────────────────────────────────────── */

  return (
    <>
      {/* Inject keyframe for enter/exit if not already in global CSS */}
      <style>{`
        @keyframes vPaletteEnter {
          from { opacity: 0; transform: translateX(-50%) scale(0.97) translateY(-6px); }
          to   { opacity: 1; transform: translateX(-50%) scale(1)    translateY(0); }
        }
        @keyframes vPaletteOut {
          from { opacity: 1; transform: translateX(-50%) scale(1)    translateY(0); }
          to   { opacity: 0; transform: translateX(-50%) scale(0.97) translateY(-4px); }
        }
      `}</style>

      {/* Scrim — fades out in sync with the palette */}
      <div
        className="v-scrim"
        onClick={triggerClose}
        aria-hidden="true"
        style={closing ? { animation: "vScrimIn 160ms var(--ease) both reverse" } : undefined}
      />

      <div
        style={paletteStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onKeyDown}
      >
        {/* ── Search input row ─────────────────────────────────────────────── */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "0 16px",
            borderBottom: "0.5px solid var(--glass-border, var(--border))",
          }}
        >
          <IconSearch
            size={15}
            stroke={1.5}
            color="var(--ink-3)"
            aria-hidden="true"
            style={{ flexShrink: 0 }}
          />
          <input
            ref={inputRef}
            className="v-palette-input"
            style={{
              border: "none",
              borderBottom: "none",
              padding: "15px 0",
              flex: 1,
              background: "transparent",
              fontSize: 15,
              fontFamily: "var(--font-ui)",
              color: "var(--ink)",
              outline: "none",
            }}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder={slashMode ? "Type a slash command…" : "Type a command, search, or /slash…"}
            role="combobox"
            aria-expanded="true"
            aria-controls="v-palette-listbox"
            aria-activedescendant={
              results[active] ? `v-cmd-${results[active].id}` : undefined
            }
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => { setQuery(""); setActive(0); inputRef.current?.focus(); }}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: 4,
                borderRadius: "var(--r-control)",
                color: "var(--ink-4)",
                display: "inline-flex",
                alignItems: "center",
                flexShrink: 0,
              }}
            >
              <IconX size={13} stroke={1.5} />
            </button>
          )}
        </div>

        {/* ── Slash-mode header ──────────────────────────────────────────────── */}
        {slashMode && (
          <div
            style={{
              padding: "7px 16px 2px",
              fontFamily: "var(--font-mono)",
              fontSize: 10,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: "var(--ink-4)",
              borderBottom: "0.5px solid var(--glass-border, var(--border))",
            }}
          >
            Slash commands
          </div>
        )}

        {/* ── Result list ──────────────────────────────────────────────────── */}
        <div
          className="v-palette-list"
          id="v-palette-listbox"
          role="listbox"
          ref={listRef}
          style={{ maxHeight: "54vh", overflowY: "auto", padding: "6px 6px" }}
        >
          {/* Recent tasks row — only visible when query is empty */}
          {showRecent && (
            <div style={{ marginBottom: 4 }}>
              <div className="v-palette-section" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <IconClock size={10} stroke={1.5} style={{ opacity: 0.6 }} aria-hidden="true" />
                Recent
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  overflowX: "auto",
                  padding: "2px 6px 8px",
                  scrollbarWidth: "none" as const,
                }}
              >
                {recent.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    title={task.title}
                    onClick={() => onNavigate("tasks")}
                    style={{
                      flexShrink: 0,
                      maxWidth: 180,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 10px",
                      background: "var(--bg-2)",
                      border: "0.5px solid var(--border)",
                      borderRadius: "var(--r-control)",
                      cursor: "pointer",
                      fontFamily: "var(--font-ui)",
                      fontSize: 11.5,
                      color: "var(--ink-2)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: stateColor(task.state),
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    />
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        flex: 1,
                      }}
                    >
                      {task.title}
                    </span>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 10,
                        color: "var(--ink-4)",
                        flexShrink: 0,
                      }}
                    >
                      {relativeTime(task.updated_at)}
                    </span>
                  </button>
                ))}
              </div>
              <div
                style={{
                  height: "0.5px",
                  background: "var(--glass-border, var(--border))",
                  margin: "0 6px 4px",
                }}
              />
            </div>
          )}

          {/* No results */}
          {results.length === 0 && (
            <div
              style={{
                padding: "28px 14px",
                textAlign: "center",
                fontSize: 13,
                color: "var(--ink-3)",
                fontFamily: "var(--font-ui)",
              }}
            >
              {slashMode
                ? `No slash command matches "${query.slice(1).trim()}"`
                : `No commands match "${query.trim()}"`}
            </div>
          )}

          {/* Grouped results */}
          {sections.map(({ section, items }) => (
            <div key={section}>
              <div className="v-palette-section">
                {section}
              </div>
              {items.map((entry) => {
                const idx = flatIndex(entry);
                const selected = idx === active;
                return (
                  <div
                    key={entry.id}
                    id={`v-cmd-${entry.id}`}
                    data-cmd-index={idx}
                    className="v-palette-item"
                    role="option"
                    aria-selected={selected}
                    onMouseMove={() => setActive(idx)}
                    onClick={() => choose(entry)}
                    style={
                      selected
                        ? {
                            background: "var(--bg-2)",
                            color: "var(--ink)",
                          }
                        : undefined
                    }
                  >
                    {/* Icon */}
                    {entry.icon && (
                      <span
                        style={{
                          display: "inline-flex",
                          color: entry.slash ? "var(--ink-2)" : "var(--ink-3)",
                          flexShrink: 0,
                        }}
                        aria-hidden="true"
                      >
                        {entry.icon}
                      </span>
                    )}

                    {/* Title with fuzzy-match highlight */}
                    <span
                      className="v-palette-item-title"
                      style={{
                        fontFamily: "var(--font-ui)",
                        fontSize: 13.5,
                        flex: 1,
                        color: "inherit",
                      }}
                    >
                      <HighlightedTitle title={entry.title} query={query} />
                    </span>

                    {/* Slash badge for slash commands */}
                    {entry.slash && (
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 10,
                          color: "var(--ink-4)",
                          background: "var(--bg-2)",
                          border: "0.5px solid var(--border)",
                          borderRadius: 4,
                          padding: "1px 5px",
                          flexShrink: 0,
                        }}
                        aria-hidden="true"
                      >
                        slash
                      </span>
                    )}

                    {/* Hint keycap */}
                    {entry.hint && !entry.slash && (
                      <span className="v-kbd" aria-hidden="true">
                        {entry.hint}
                      </span>
                    )}

                    {/* Enter indicator on active row */}
                    {selected && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 20,
                          height: 20,
                          background: "var(--bg-2)",
                          border: "0.5px solid var(--border-2)",
                          borderRadius: 5,
                          flexShrink: 0,
                        }}
                        aria-hidden="true"
                      >
                        <IconCornerDownLeft size={11} stroke={1.5} color="var(--ink-4)" />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {/* ── Footer: keyboard hints ───────────────────────────────────────── */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "8px 16px",
            borderTop: "0.5px solid var(--glass-border, var(--border))",
            fontFamily: "var(--font-ui)",
            fontSize: 11,
            color: "var(--ink-4)",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span className="v-kbd">↑</span>
            <span className="v-kbd">↓</span>
            <span style={{ marginLeft: 2 }}>Move</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span className="v-kbd">↵</span>
            <span style={{ marginLeft: 2 }}>Open</span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span className="v-kbd">esc</span>
            <span style={{ marginLeft: 2 }}>Close</span>
          </span>
          <span
            style={{
              marginLeft: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span className="v-kbd">/</span>
            <span>Slash commands</span>
          </span>
        </div>
      </div>
    </>
  );
}
