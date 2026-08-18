/**
 * Dropdown - a small, premium, self-styled select replacement.
 *
 * Native <select> popups are unstyled OS chrome and read as "cheap". This is a
 * custom listbox: a trigger (you supply its className + leading icon) that opens
 * a glass popover of options with hover rows, a selected check, click-outside +
 * Esc to close, and arrow-key navigation.
 *
 * The menu is rendered in a PORTAL with fixed positioning so it escapes any
 * ancestor `overflow: hidden` (e.g. the overlay pills clip their inner glow) and
 * any stacking context. Position is measured from the trigger and re-measured on
 * scroll/resize. Opacity stays at its base so a throttled background window can
 * never leave it invisible. House style: no em dashes; ochre stays trust-only.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, ReactNode } from "react";
import { IconChevronDown, IconCheck } from "@tabler/icons-react";

export type DropdownOption = {
  value: string;
  label: string;
  hint?: string;
};

const STYLE_ID = "v-dropdown-styles";
const STYLE = `
@keyframes vddIn { from { transform: translateY(-6px) scale(0.97); } to { transform: translateY(0) scale(1); } }
.v-dd-menu { animation: vddIn 0.16s cubic-bezier(0.22,1,0.36,1) both; }
.v-dd-opt { transition: background 0.12s ease; }
.v-dd-opt:hover, .v-dd-opt[data-active="true"] { background: var(--bg-2, rgba(127,127,127,0.14)); }
.v-dd-trigger-chev { transition: transform 0.18s ease; }
[aria-expanded="true"] .v-dd-trigger-chev { transform: rotate(180deg); }
`;

function ensureStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = STYLE;
  document.head.appendChild(el);
}

export function Dropdown({
  value,
  options,
  onChange,
  leadingIcon,
  placeholder = "Select",
  triggerClassName,
  triggerStyle,
  menuWidth = 200,
  align = "left",
  ariaLabel,
}: {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  leadingIcon?: ReactNode;
  placeholder?: string;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  menuWidth?: number;
  align?: "left" | "right";
  ariaLabel?: string;
}) {
  ensureStyles();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    let left = align === "right" ? r.right - menuWidth : r.left;
    left = Math.min(Math.max(8, left), vw - menuWidth - 8);
    setCoords({ top: Math.round(r.bottom + 7), left: Math.round(left) });
  }, [align, menuWidth]);

  useEffect(() => {
    if (!open) return;
    place();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
      else if (e.key === "Enter" && active >= 0) { e.preventDefault(); onChange(options[active]!.value); close(); }
    };
    const onReflow = () => place();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, active, options, onChange, close, place]);

  const menu = open && coords && typeof document !== "undefined"
    ? createPortal(
        <div
          ref={menuRef}
          className="v-dd-menu"
          role="listbox"
          style={{
            position: "fixed",
            top: coords.top,
            left: coords.left,
            width: menuWidth,
            maxHeight: 300,
            overflowY: "auto",
            zIndex: 2000,
            padding: 5,
            borderRadius: 13,
            background: "color-mix(in srgb, var(--surface, #16181c) 88%, transparent)",
            backdropFilter: "blur(24px) saturate(180%)",
            WebkitBackdropFilter: "blur(24px) saturate(180%)",
            border: "0.5px solid var(--border, rgba(127,127,127,0.28))",
            boxShadow:
              "0 20px 48px -14px rgba(0,0,0,0.55), inset 0 1px 0 color-mix(in srgb, #ffffff 38%, transparent)",
          }}
        >
          {options.map((o, i) => {
            const isSel = o.value === value;
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={isSel}
                data-active={i === active}
                className="v-dd-opt"
                onMouseEnter={() => setActive(i)}
                onClick={() => { onChange(o.value); close(); }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  width: "100%",
                  padding: "8px 10px",
                  border: "none",
                  borderRadius: 9,
                  background: "transparent",
                  color: "var(--ink, #f2f1ec)",
                  fontSize: 13,
                  fontFamily: "var(--font-ui)",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {o.label}
                  {o.hint && (
                    <span style={{ color: "var(--ink-3, #8a8a83)", fontSize: 11.5, marginLeft: 7 }}>{o.hint}</span>
                  )}
                </span>
                {isSel && <IconCheck size={14} stroke={2.2} style={{ flex: "none", opacity: 0.85 }} />}
              </button>
            );
          })}
        </div>,
        document.body,
      )
    : null;

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        style={triggerStyle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          setActive(options.findIndex((o) => o.value === value));
          setOpen((o) => !o);
        }}
      >
        {leadingIcon}
        <span className="ovl-chip-label" style={{ whiteSpace: "nowrap" }}>{selected ? selected.label : placeholder}</span>
        <IconChevronDown size={13} stroke={2} className="v-dd-trigger-chev" style={{ opacity: 0.6, flex: "none" }} />
      </button>
      {menu}
    </div>
  );
}

export default Dropdown;
