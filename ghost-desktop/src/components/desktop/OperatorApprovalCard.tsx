/**
 * OperatorApprovalCard, the approval surface for one proposed desktop action.
 *
 * Computer use never acts silently. Before Vance clicks, types, or opens
 * anything, it proposes the action here, with an annotated screenshot showing
 * exactly where it intends to act. You approve or reject. Approve calls the
 * desktop approve route; the backend re-checks every safety gate before running.
 *
 * Ochre is reserved for trust: it appears here only on the Approve action and
 * the "your call" framing, never as decoration.
 *
 * Self-contained and presentational: pass a proposal plus onApprove / onReject.
 * Wire it wherever desktop tasks surface (overlay, workspace, or a dedicated
 * panel). It does not fetch on its own.
 *
 * House style: no em dashes.
 */

import { useState } from "react";
import type { ReactElement } from "react";
import { IconCheck, IconX, IconDeviceDesktop, IconPhotoOff } from "@tabler/icons-react";
import { screenshotUrl } from "../../api/client";
import type { DesktopProposal, DesktopDecisionResult } from "../../hooks/useDesktopOperator";

interface Props {
  proposal: DesktopProposal;
  /** Called on Approve. Should hit the desktop approve route. */
  onApprove: (id: string) => Promise<DesktopDecisionResult>;
  /** Called on Reject. Should hit the desktop reject route. */
  onReject: (id: string) => Promise<DesktopDecisionResult>;
  /** Optional callback after a decision resolves (e.g. to toast). */
  onResolved?: (verb: "approve" | "reject", result: DesktopDecisionResult) => void;
}

export function OperatorApprovalCard({ proposal, onApprove, onReject, onResolved }: Props): ReactElement {
  const [busy, setBusy] = useState<null | "approve" | "reject">(null);
  const [shotFailed, setShotFailed] = useState(false);

  const decide = async (verb: "approve" | "reject") => {
    if (busy) return;
    setBusy(verb);
    try {
      const result = verb === "approve" ? await onApprove(proposal.id) : await onReject(proposal.id);
      onResolved?.(verb, result);
    } finally {
      setBusy(null);
    }
  };

  const shotSrc = proposal.screenshot ? screenshotUrl(proposal.screenshot) : null;

  return (
    <div
      className="v-card"
      style={{
        padding: 0,
        overflow: "hidden",
        borderColor: "var(--approval-border)",
      }}
    >
      {/* Header: what is being proposed, with the ochre trust framing. */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 12,
          padding: "16px 18px 14px",
          background: "var(--approval-bg)",
          borderBottom: "0.5px solid var(--approval-border)",
        }}
      >
        <div
          aria-hidden
          style={{
            width: 34, height: 34, borderRadius: 9, flexShrink: 0,
            background: "var(--bg-3)", border: "0.5px solid var(--approval-border)",
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "var(--approval-ink-2)",
          }}
        >
          <IconDeviceDesktop size={18} stroke={1.6} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 3 }}>
            <span
              style={{
                fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.12em",
                textTransform: "uppercase", color: "var(--approval-ink-2)",
              }}
            >
              Computer use, your call
            </span>
            {proposal.action && (
              <span
                style={{
                  fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--approval-ink)",
                  background: "var(--bg-3)", border: "0.5px solid var(--approval-border)",
                  borderRadius: "var(--r-control)", padding: "1px 7px",
                }}
              >
                {proposal.action}
              </span>
            )}
          </div>
          <div
            style={{
              fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)",
              lineHeight: 1.45, wordBreak: "break-word",
            }}
          >
            {proposal.summary}
          </div>
          {proposal.target && (
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", marginTop: 4, lineHeight: 1.5 }}>
              Target: <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>{proposal.target}</span>
            </div>
          )}
        </div>
      </div>

      {/* Annotated screenshot, the proof of where it intends to act. */}
      <div
        style={{
          background: "var(--bg-2)",
          borderBottom: "0.5px solid var(--border)",
          display: "flex", alignItems: "center", justifyContent: "center",
          minHeight: shotSrc && !shotFailed ? undefined : 96,
          padding: shotSrc && !shotFailed ? 0 : 18,
        }}
      >
        {shotSrc && !shotFailed ? (
          <img
            src={shotSrc}
            alt="Annotated screenshot of the proposed action"
            onError={() => setShotFailed(true)}
            style={{ display: "block", width: "100%", height: "auto", maxHeight: 340, objectFit: "contain" }}
          />
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--ink-3)", fontFamily: "var(--font-ui)", fontSize: 12 }}>
            <IconPhotoOff size={15} stroke={1.5} />
            {proposal.screenshot ? "Screenshot could not be loaded." : "No screenshot for this action."}
          </div>
        )}
      </div>

      {/* Decision row. Approve carries the ochre trust weight; Reject is plain. */}
      <div style={{ display: "flex", gap: 8, padding: "12px 14px", justifyContent: "flex-end" }}>
        <button
          className="v-btn v-btn--ghost v-focus"
          disabled={busy !== null}
          onClick={() => void decide("reject")}
          style={{ fontSize: 12.5 }}
        >
          <span className="v-btn-icon"><IconX size={14} stroke={1.75} /></span>
          {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
        <button
          className="v-btn v-btn--approval v-focus"
          disabled={busy !== null}
          onClick={() => void decide("approve")}
          style={{ fontSize: 12.5 }}
        >
          <span className="v-btn-icon"><IconCheck size={14} stroke={2} /></span>
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
      </div>
    </div>
  );
}
