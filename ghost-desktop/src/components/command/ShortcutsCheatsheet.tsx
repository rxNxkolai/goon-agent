/**
 * ShortcutsCheatsheet — the keyboard shortcuts reference (QoL, UI revamp 2026-06-10).
 *
 * Mounted once in App.tsx. Opens on UI_EVENTS.shortcuts (bound to "?" in App's
 * global keydown hook, and to the "Open keyboard shortcuts" command). Renders a
 * .v-scrim + a centered card grouping shortcuts into sections, each row showing
 * a label and its .v-kbd key caps. Escape or backdrop click closes.
 *
 * Platform-aware: shows ⌘ on macOS, Ctrl elsewhere, so the displayed keys match
 * what the user actually presses. Presentational only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconKeyboard, IconX } from "@tabler/icons-react";
import { UI_EVENTS } from "../../lib/uiEvents";

interface Shortcut {
  label: string;
  keys: string[];
}
interface ShortcutGroup {
  heading: string;
  items: Shortcut[];
}

function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
}

export function ShortcutsCheatsheet() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(UI_EVENTS.shortcuts, onOpen as EventListener);
    return () => window.removeEventListener(UI_EVENTS.shortcuts, onOpen as EventListener);
  }, []);

  // Escape closes; focus the close button on open for keyboard users.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    };
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => closeRef.current?.focus(), 20);
    return () => { window.removeEventListener("keydown", onKey); clearTimeout(t); };
  }, [open]);

  const mod = useMemo(() => (isMac() ? "⌘" : "Ctrl"), []);

  const groups: ShortcutGroup[] = useMemo(() => [
    {
      heading: "General",
      items: [
        { label: "Open command palette", keys: [mod, "K"] },
        { label: "Search conversations", keys: [mod, "K", "then type"] },
        { label: "Keyboard shortcuts", keys: ["?"] },
        { label: "Close overlay", keys: ["Esc"] },
      ],
    },
    {
      heading: "Navigate",
      items: [
        { label: "Go home", keys: ["G", "then", "H"] },
        { label: "New session", keys: ["N"] },
        { label: "Run any command", keys: [mod, "K"] },
      ],
    },
    {
      heading: "Home activity",
      items: [
        { label: "Move through rows", keys: ["J", "K"] },
        { label: "Open receipt", keys: ["↵"] },
        { label: "Clear selection", keys: ["Esc"] },
      ],
    },
    {
      heading: "Governor tray",
      items: [
        { label: "Approve hold", keys: ["A"] },
        { label: "Deny hold", keys: ["D"] },
        { label: "Move selection", keys: ["J", "K"] },
        { label: "Close tray", keys: ["Esc"] },
      ],
    },
    {
      heading: "Conversation",
      items: [
        { label: "New conversation", keys: [mod, "K", "→ New"] },
        { label: "Send message", keys: ["↵"] },
        { label: "New line", keys: ["Shift", "↵"] },
      ],
    },
  ], [mod]);

  if (!open) return null;

  return (
    <>
      <div className="v-scrim" onClick={() => setOpen(false)} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="v-shortcuts-title"
        style={{
          position: "fixed",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          width: "min(540px, calc(100vw - 48px))",
          maxHeight: "82vh",
          zIndex: 61,
          background: "var(--surface)",
          border: "0.5px solid var(--border-2)",
          borderRadius: "calc(var(--r-card) + 2px)",
          boxShadow: "var(--shadow-pop)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          animation: "vPaletteIn 200ms var(--ease) both",
        }}
      >
        <div
          style={{
            display: "flex", alignItems: "center", gap: 10,
            padding: "16px 18px", borderBottom: "0.5px solid var(--border)",
          }}
        >
          <IconKeyboard size={17} stroke={1.5} color="var(--ink-3)" aria-hidden="true" />
          <h2
            id="v-shortcuts-title"
            style={{
              margin: 0, flex: 1, fontFamily: "var(--font-display)",
              fontWeight: 300, fontSize: 19, color: "var(--ink)", letterSpacing: "0.01em",
            }}
          >
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="v-icon-btn"
            onClick={() => setOpen(false)}
            aria-label="Close shortcuts"
          >
            <IconX size={16} stroke={1.5} />
          </button>
        </div>

        <div style={{ padding: "8px 18px 18px", overflowY: "auto" }}>
          {groups.map((g) => (
            <section key={g.heading} style={{ marginTop: 14 }}>
              <div
                style={{
                  fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.14em",
                  textTransform: "uppercase", color: "var(--ink-4)", marginBottom: 6,
                }}
              >
                {g.heading}
              </div>
              {g.items.map((s) => (
                <div
                  key={s.label}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "space-between",
                    gap: 16, padding: "8px 0", borderBottom: "0.5px solid var(--border)",
                  }}
                >
                  <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)" }}>
                    {s.label}
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
                    {s.keys.map((k, i) => (
                      <span key={`${s.label}-${i}`} className="v-kbd">{k}</span>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
