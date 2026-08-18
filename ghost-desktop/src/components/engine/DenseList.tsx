/**
 * DenseList — the row grammar of the rebuilt app (engine primitive).
 * GroupHeader: a floating label with count, hairline, and right hint
 * (no gray bars, per the v6.1 review). DenseRow: a 32px working row with
 * leading/trailing slots and hover-revealed actions; tone="hold" renders
 * the single ochre trust island.
 */
import type { ReactElement, ReactNode } from "react";

export function GroupHeader({ label, count, hint }: {
  label: string;
  count?: number;
  hint?: string;
}): ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7, margin: "18px 2px 4px", fontSize: "var(--t-meta)", fontWeight: 500, color: "var(--ink-3)" }}>
      <b style={{ fontWeight: 500 }}>{label}</b>
      {typeof count === "number" && (
        <em style={{ fontStyle: "normal", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-4)" }}>{count}</em>
      )}
      <span style={{ flex: 1, height: 1, background: "var(--border)", opacity: 0.7 }} />
      {hint && <span style={{ fontWeight: 400, fontSize: "var(--t-micro)", color: "var(--ink-4)" }}>{hint}</span>}
    </div>
  );
}

export interface DenseRowProps {
  leading?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** Mid-row content (progress, chips) between title and the right edge. */
  middle?: ReactNode;
  /** Right-aligned mono metadata (times, costs, states). */
  trailing?: ReactNode;
  /** Buttons; visible on hover unless the row is a hold. */
  actions?: ReactNode;
  tone?: "default" | "hold";
  onOpen?: () => void;
  ariaLabel?: string;
}

export function DenseRow({ leading, title, detail, middle, trailing, actions, tone = "default", onOpen, ariaLabel }: DenseRowProps): ReactElement {
  return (
    <div
      className={tone === "hold" ? "eng-row eng-row--hold" : "eng-row"}
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen ? 0 : undefined}
      aria-label={ariaLabel}
      onClick={onOpen}
      onKeyDown={onOpen ? (e) => { if (e.key === "Enter") onOpen(); } : undefined}
    >
      {leading}
      <b style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</b>
      {detail && (
        <i style={{ fontStyle: "normal", color: "var(--ink-3)", fontSize: "var(--t-body)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
          {detail}
        </i>
      )}
      {middle}
      <span style={{ flex: 1 }} />
      {actions && <span className="eng-row-actions">{actions}</span>}
      {trailing && (
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-3)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {trailing}
        </span>
      )}
    </div>
  );
}
