/**
 * Vance Sprint 6, Section 3 — global centered search modal.
 * Triggers: Search nav button OR Cmd+K / Ctrl+K.
 * Listens for `vance:search-open` custom event (dispatched by Sidebar).
 * Keyboard nav: Up/Down to move highlight, Enter to select, Escape to close.
 * Backdrop click also closes.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  IconSearch, IconMessage, IconBolt, IconUsers, IconSettings,
} from "@tabler/icons-react";
import { useChatHistory } from "../../hooks/useChatHistory";
import { useAgents } from "../../hooks/useAgents";
import { useTasksV2 } from "../../hooks/useTasksV2";
import type { View } from "../../App";

type ResultKind = "chat" | "task" | "agent" | "settings";

interface SearchResult {
  id: string;
  kind: ResultKind;
  primary: string;
  secondary: string;
  trailing?: string;
  payload: { view?: View; chatId?: string; settingsTab?: string };
}

interface Props {
  onNavigate: (view: View) => void;
}

const SETTINGS_SECTIONS: Array<{ id: string; label: string; tab: string }> = [
  { id: "set-personalization", label: "Personalization", tab: "personalize" },
  { id: "set-models",          label: "Models",          tab: "models" },
  { id: "set-behavior",        label: "Behavior",        tab: "behavior" },
  { id: "set-privacy",         label: "Privacy",         tab: "privacy" },
  { id: "set-connections",     label: "Connections",     tab: "connections" },
  { id: "set-permissions",     label: "Permissions",     tab: "permissions" },
  { id: "set-accessibility",   label: "Accessibility",   tab: "accessibility" },
  { id: "set-account",         label: "Account",         tab: "account" },
  { id: "set-about",           label: "About",           tab: "about" },
];

export function SearchModal({ onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [animateIn, setAnimateIn] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { chats, selectChat } = useChatHistory();
  const { agents } = useAgents();
  const tasks = useTasksV2();

  // Open via the shared `vance:search-open` signal — dispatched by the nav
  // search button and by the command palette's "Search conversations" command.
  // Cmd/Ctrl+K is now owned by the command palette (App's global keydown hook),
  // so this modal no longer binds it directly.
  useEffect(() => {
    const openHandler = () => setOpen(true);
    window.addEventListener("vance:search-open", openHandler);
    return () => {
      window.removeEventListener("vance:search-open", openHandler);
    };
  }, []);

  // Reset state on open; animate.
  useEffect(() => {
    if (open) {
      setQuery("");
      setDebounced("");
      setHighlight(0);
      // next frame so initial render uses pre-animation styles
      requestAnimationFrame(() => setAnimateIn(true));
      const t = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(t);
    } else {
      setAnimateIn(false);
    }
  }, [open]);

  // Debounce query updates 150ms.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim().toLowerCase()), 150);
    return () => clearTimeout(t);
  }, [query]);

  const results = useMemo<SearchResult[]>(() => {
    if (!debounced) {
      return chats.slice(0, 8).map((c) => ({
        id: `chat-${c.id}`,
        kind: "chat" as const,
        primary: c.title || "Untitled",
        secondary: "Recent conversation",
        payload: { view: "home", chatId: c.id },
      }));
    }
    const out: SearchResult[] = [];
    for (const c of chats) {
      if ((c.title || "").toLowerCase().includes(debounced)) {
        out.push({ id: `chat-${c.id}`, kind: "chat", primary: c.title || "Untitled", secondary: "Chat", payload: { view: "home", chatId: c.id } });
      }
    }
    for (const a of agents) {
      if (a.name.toLowerCase().includes(debounced)) {
        out.push({ id: `agent-${a.id}`, kind: "agent", primary: a.name, secondary: a.role, payload: { view: "agents" } });
      }
    }
    for (const t of tasks.tasks) {
      if ((t.title || "").toLowerCase().includes(debounced)) {
        out.push({ id: `task-${t.id}`, kind: "task", primary: t.title || "Task", secondary: "Task", payload: { view: "tasks" } });
      }
    }
    for (const s of SETTINGS_SECTIONS) {
      if (s.label.toLowerCase().includes(debounced)) {
        out.push({ id: s.id, kind: "settings", primary: s.label, secondary: "Settings", payload: { view: "settings", settingsTab: s.tab } });
      }
    }
    return out.slice(0, 40);
  }, [debounced, chats, agents, tasks.tasks]);

  // Clamp highlight when results change.
  useEffect(() => {
    if (highlight >= results.length) setHighlight(Math.max(0, results.length - 1));
  }, [results.length, highlight]);

  const close = () => setOpen(false);

  const choose = (r: SearchResult) => {
    if (r.payload.chatId) selectChat(r.payload.chatId);
    if (r.payload.view) onNavigate(r.payload.view);
    if (r.payload.settingsTab) {
      window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: r.payload.settingsTab } }));
    }
    close();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(results.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = results[highlight];
      if (r) choose(r);
    }
  };

  // Scroll highlighted row into view.
  useEffect(() => {
    if (!listRef.current) return;
    const row = listRef.current.querySelector<HTMLElement>(`[data-row-index="${highlight}"]`);
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={close}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        zIndex: 200,
        opacity: animateIn ? 1 : 0,
        transition: "opacity 150ms ease",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "12vh",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
        className="v-glass-strong v-rise-sm"
        style={{
          width: 600,
          maxHeight: "70vh",
          borderRadius: 16,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          opacity: animateIn ? 1 : 0,
          transform: animateIn ? "scale(1)" : "scale(0.96)",
          transition: "opacity 150ms ease-out, transform 150ms ease-out",
          boxShadow: "0 24px 64px rgba(0,0,0,0.25)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "18px 16px" }}>
          <IconSearch size={16} stroke={1.5} color="var(--ink-3)" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations, agents, work, settings…"
            style={{
              flex: 1,
              border: "none",
              outline: "none",
              background: "transparent",
              fontSize: 15,
              color: "var(--ink)",
              fontFamily: "var(--font-ui)",
              padding: 0,
            }}
          />
        </div>
        <div style={{ height: "0.5px", background: "var(--border)" }} />

        <div ref={listRef} style={{ overflowY: "auto", maxHeight: "calc(70vh - 60px)" }}>
          {results.length === 0 ? (
            <div style={{ padding: "32px 16px", textAlign: "center", fontSize: 13, color: "var(--ink-3)" }}>
              {debounced ? `No results for "${query}"` : "Start typing to search"}
            </div>
          ) : (
            <>
              {!debounced && (
                <div style={{ padding: "10px 16px 4px", fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink-3)", fontWeight: 500 }}>
                  Recent
                </div>
              )}
              {results.map((r, idx) => (
                <SearchRow
                  key={r.id}
                  index={idx}
                  highlighted={idx === highlight}
                  result={r}
                  onHover={() => setHighlight(idx)}
                  onClick={() => choose(r)}
                />
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SearchRow({ index, highlighted, result, onHover, onClick }: {
  index: number;
  highlighted: boolean;
  result: SearchResult;
  onHover: () => void;
  onClick: () => void;
}) {
  const Icon =
    result.kind === "chat"     ? IconMessage  :
    result.kind === "task"     ? IconBolt     :
    result.kind === "agent"    ? IconUsers    :
                                 IconSettings;
  return (
    <div
      data-row-index={index}
      onMouseEnter={onHover}
      onClick={onClick}
      style={{
        height: 44,
        padding: "0 16px",
        display: "flex",
        alignItems: "center",
        gap: 12,
        background: highlighted ? "var(--bg-2)" : "transparent",
        cursor: "pointer",
      }}
    >
      <Icon size={16} stroke={1.5} color="var(--ink-3)" />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: 13, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{result.primary}</div>
        <div style={{ fontFamily: "var(--font-ui)", fontWeight: 400, fontSize: 11, color: "var(--ink-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{result.secondary}</div>
      </div>
      {result.trailing && (
        <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{result.trailing}</div>
      )}
    </div>
  );
}
