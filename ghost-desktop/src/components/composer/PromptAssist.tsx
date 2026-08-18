/**
 * PromptAssist, the composer "prompt assist" control.
 *
 * A small, tasteful icon-button that opens a tiny menu of one-tap text
 * transforms (Rewrite, Simplify, More specific, Shorter). Each action takes the
 * current composer text, runs a quick on-device transform, and REPLACES the
 * input with the improved version via `onApply`. It NEVER sends: the user still
 * hits send and reviews first.
 *
 * Non-destructive + honest:
 *   - Disabled (with a clear tooltip) when the input is empty, while a transform
 *     is running, or when no local model is reachable (no dead buttons).
 *   - On failure it shows a friendly toast and leaves the user's text untouched.
 *
 * Two visual variants so it sits cleanly in either composer:
 *   - "compose":  the main WorkspaceView compose card (v-icon-btn styling).
 *   - "overlay":  the compact VanceOverlay controls row (ovl-toggle styling).
 *
 * Locked brand: single ochre (var(--accent)) is reserved for trust/approval and
 * is NOT used here; the control uses neutral ink surfaces.
 *
 * House style: no em dashes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { IconWand, IconCheck } from "@tabler/icons-react";
import { usePromptAssist, ASSIST_ACTIONS, type AssistMode } from "../../hooks/usePromptAssist";
import { toast } from "../../lib/uiEvents";

export interface PromptAssistProps {
  /** The current composer text. */
  text: string;
  /** Replace the composer text with the improved version. */
  onApply: (improved: string) => void;
  /** Visual variant: main compose card vs compact overlay. */
  variant?: "compose" | "overlay";
}

export function PromptAssist({ text, onApply, variant = "compose" }: PromptAssistProps) {
  const { available, unavailableHint, pending, transform } = usePromptAssist();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const hasText = text.trim().length > 0;
  const busy = pending !== null;
  // No dead buttons: disabled when empty, busy, or no local model available.
  const disabled = !hasText || busy || !available;

  const tooltip = !available
    ? unavailableHint
    : !hasText
    ? "Type something first, then improve it"
    : busy
    ? "Improving your text..."
    : "Improve your text before sending";

  // Close the menu on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = useCallback(
    async (mode: AssistMode) => {
      setOpen(false);
      const current = text.trim();
      if (!current) return;
      const res = await transform(current, mode);
      if (res.ok && res.text) {
        onApply(res.text);
        toast("Text improved. Review and send.", { type: "success" });
      } else if (res.error) {
        // Friendly copy only; the user's text is left exactly as it was.
        toast(res.error, { type: "error" });
      }
    },
    [text, transform, onApply],
  );

  const onTriggerClick = useCallback(() => {
    if (disabled) return;
    setOpen((v) => !v);
  }, [disabled]);

  // ── Trigger button (variant-styled) ────────────────────────────────────────
  const trigger =
    variant === "overlay" ? (
      <button
        type="button"
        className="ovl-toggle"
        onClick={onTriggerClick}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Improve text"
        title={tooltip}
        data-on={open}
      >
        {busy ? <span className="ovl-spinner" aria-hidden="true" /> : <IconWand size={13} stroke={1.6} />}
        Improve
      </button>
    ) : (
      <button
        type="button"
        className="v-icon-btn sm v-focus v-tip"
        onClick={onTriggerClick}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Improve text"
        data-tip="Improve"
        style={busy ? { opacity: 0.7 } : undefined}
      >
        <span className="v-icon-glyph">
          {busy ? (
            <span
              aria-hidden
              className="v-breath"
              style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--ink-3)" }}
            />
          ) : (
            <IconWand size={16} stroke={1.5} />
          )}
        </span>
      </button>
    );

  // ── Action menu (shared markup, variant-aware positioning) ──────────────────
  const menu = open ? (
    <div
      className="ghost-scale-in"
      role="menu"
      aria-label="Improve text"
      style={{
        position: "absolute",
        bottom: variant === "overlay" ? 30 : 36,
        left: 0,
        minWidth: 192,
        background: "var(--surface)",
        border: "0.5px solid var(--border)",
        borderRadius: 10,
        padding: "4px 0",
        zIndex: 60,
        boxShadow: "var(--shadow-pop, 0 8px 28px rgba(0,0,0,0.16))",
      }}
    >
      {ASSIST_ACTIONS.map((a) => (
        <button
          key={a.mode}
          type="button"
          role="menuitem"
          className="v-focus"
          onClick={() => void run(a.mode)}
          title={a.hint}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            width: "100%",
            padding: "8px 12px",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            textAlign: "left",
            fontFamily: "var(--font-ui)",
            color: "var(--ink)",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-2)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
        >
          <IconCheck size={13} stroke={1.6} style={{ color: "var(--ink-3)", opacity: 0, flexShrink: 0 }} aria-hidden />
          <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
            <span style={{ fontSize: 13, lineHeight: 1.2 }}>{a.label}</span>
            <span style={{ fontSize: 11, color: "var(--ink-3)", lineHeight: 1.2 }}>{a.hint}</span>
          </span>
        </button>
      ))}
    </div>
  ) : null;

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      {trigger}
      {menu}
    </div>
  );
}

export default PromptAssist;
