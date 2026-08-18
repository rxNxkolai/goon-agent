/**
 * Vance v3 — Scroll area with top/bottom shadow overlays.
 * Shadows fade in when content exists above or below the visible area.
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

interface Props {
  children: ReactNode;
  style?: CSSProperties;
  contentStyle?: CSSProperties;
  className?: string;
  /** Re-evaluate shadows when this value changes (e.g. messages.length). */
  deps?: ReadonlyArray<unknown>;
}

export function ScrollArea({ children, style, contentStyle, className, deps = [] }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(false);
  const [bottom, setBottom] = useState(false);

  const recalc = () => {
    const el = ref.current;
    if (!el) return;
    setTop(el.scrollTop > 8);
    setBottom(el.scrollTop + el.clientHeight < el.scrollHeight - 8);
  };

  useEffect(() => { recalc(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, deps);
  useEffect(() => {
    const ro = typeof ResizeObserver !== "undefined" && ref.current ? new ResizeObserver(recalc) : null;
    if (ro && ref.current) ro.observe(ref.current);
    return () => { ro?.disconnect(); };
  }, []);

  return (
    <div className={className} style={{ position: "relative", flex: 1, overflow: "hidden", ...style }}>
      <div
        ref={ref}
        onScroll={recalc}
        style={{ position: "absolute", inset: 0, overflowY: "auto", ...contentStyle }}
      >
        {children}
      </div>
      <div
        aria-hidden
        style={{
          position: "absolute", top: 0, left: 0, right: 0, height: 48,
          background: "linear-gradient(to bottom, var(--bg) 0%, transparent 100%)",
          pointerEvents: "none",
          zIndex: 10,
          opacity: top ? 1 : 0,
          transition: "opacity 150ms ease",
        }}
      />
      <div
        aria-hidden
        style={{
          position: "absolute", bottom: 0, left: 0, right: 0, height: 48,
          background: "linear-gradient(to top, var(--bg) 0%, transparent 100%)",
          pointerEvents: "none",
          zIndex: 10,
          opacity: bottom ? 1 : 0,
          transition: "opacity 150ms ease",
        }}
      />
    </div>
  );
}
