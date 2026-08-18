/**
 * KeyBar — a slim keyboard hint line (engine primitive).
 * The launcher shows no footer; list views may mount this under a toolbar.
 * Kept deliberately tiny after the v6.1 "shortcuts too bulky" note.
 */
import type { ReactElement, ReactNode } from "react";

interface Props {
  keys: Array<{ k: string; label: string }>;
  right?: ReactNode;
}

export function KeyBar({ keys, right }: Props): ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 10, color: "var(--ink-4)" }}>
      {keys.map(({ k, label }) => (
        <span key={`${k}-${label}`} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <kbd className="eng-kbd">{k}</kbd> {label}
        </span>
      ))}
      {right && <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-4)" }}>{right}</span>}
    </div>
  );
}
