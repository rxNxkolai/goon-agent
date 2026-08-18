/**
 * EmptyRow — the only allowed empty state inside working views.
 * One instruction row with an optional action. Never a brochure panel.
 */
import type { ReactElement } from "react";

interface Props {
  text: string;
  action?: { label: string; onClick: () => void };
}

export function EmptyRow({ text, action }: Props): ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, height: "var(--row-h)", padding: "0 8px", fontSize: "var(--t-body)", color: "var(--ink-3)" }}>
      {text}
      {action && (
        <button type="button" className="eng-btn" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
