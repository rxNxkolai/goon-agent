/**
 * Vance v3 — TabBar with sliding animated indicator.
 * The indicator's left/width animate via CSS transition (cubic-bezier).
 */
import { useLayoutEffect, useRef, useState } from "react";

export interface TabDef {
  id: string;
  label: string;
  badge?: number;
}

interface Props {
  tabs: TabDef[];
  activeTab: string;
  onTabChange: (id: string) => void;
}

export function TabBar({ tabs, activeTab, onTabChange }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pos, setPos] = useState<{ left: number; width: number }>({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const el = btnRefs.current[activeTab];
    const wrap = wrapRef.current;
    if (!el || !wrap) return;
    const wrapRect = wrap.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    setPos({ left: elRect.left - wrapRect.left, width: elRect.width });
  }, [activeTab, tabs.map((t) => t.id + ":" + (t.badge ?? "")).join("|")]);

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "flex", gap: 4, borderBottom: "0.5px solid var(--border)", marginBottom: 20 }}>
      {tabs.map((t) => (
        <button
          key={t.id}
          ref={(el) => { btnRefs.current[t.id] = el; }}
          onClick={() => onTabChange(t.id)}
          style={{
            background: "transparent",
            border: "none",
            padding: "10px 14px",
            fontSize: 12.5,
            color: activeTab === t.id ? "var(--ink)" : "var(--ink-3)",
            fontWeight: activeTab === t.id ? 500 : 400,
            cursor: "pointer",
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          {t.label}
          {typeof t.badge === "number" && t.badge > 0 && (
            <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 999, background: "var(--bg-3)", color: "var(--ink-2)" }}>
              {t.badge}
            </span>
          )}
        </button>
      ))}
      <span
        aria-hidden
        style={{
          position: "absolute",
          bottom: -0.5,
          left: pos.left,
          width: pos.width,
          height: 2,
          background: "var(--ink)",
          borderRadius: 1,
          transition: "left 250ms cubic-bezier(0.4, 0, 0.2, 1), width 250ms cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      />
    </div>
  );
}
