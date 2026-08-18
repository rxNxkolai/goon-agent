/**
 * HoldCard — the ochre approval object (engine primitive).
 * The ONLY loud trust surface in the app. Standalone card for threads,
 * or `compact` for column and list placements. Approve wording names the
 * consequence; nothing here ever auto-runs.
 */
import type { ReactElement } from "react";
import { Seal } from "./Seal";
import type { SealName } from "./engineLogic";

interface Props {
  agent: SealName | null;
  title: string;
  detail?: string;
  waitingLabel?: string;
  approveLabel?: string;
  onApprove: () => void;
  onReview: () => void;
  onHold?: () => void;
  compact?: boolean;
}

export function HoldCard({
  agent, title, detail, waitingLabel, approveLabel = "Approve",
  onApprove, onReview, onHold, compact = false,
}: Props): ReactElement {
  return (
    <div
      style={{
        border: "1px solid var(--approval-border)",
        borderRadius: compact ? "var(--r-control, 8px)" : 10,
        background: "var(--approval-bg)",
        padding: compact ? "7px 9px" : "9px 12px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: compact ? "var(--t-body)" : "var(--t-row)", fontWeight: 500, color: "var(--ink)" }}>
        {agent && <Seal name={agent} size={compact ? 16 : 18} />}
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
        {waitingLabel && (
          <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--approval-ink)", fontWeight: 400 }}>
            {waitingLabel}
          </span>
        )}
      </div>
      {detail && (
        <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--approval-ink)", margin: "3px 0 7px" }}>
          {detail}
        </div>
      )}
      <div style={{ display: "flex", gap: 5, marginTop: detail ? 0 : 7 }}>
        <button type="button" className="eng-btn eng-btn--ochre-solid" onClick={onApprove}>{approveLabel}</button>
        <button type="button" className="eng-btn eng-btn--ochre" onClick={onReview}>Review</button>
        {onHold && <button type="button" className="eng-btn eng-btn--ochre" onClick={onHold}>Hold</button>}
      </div>
    </div>
  );
}
