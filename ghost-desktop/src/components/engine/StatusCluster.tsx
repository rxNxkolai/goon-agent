/**
 * StatusCluster — header-mounted system status (engine primitive).
 * Replaces every banner and the 30px strip (cut 2026-07-17 as "doing too
 * much"): a tiny sandbox chip, the Claude-style spend ring, and the ochre
 * kill-switch icon button. Honest: no budget = no ring; missing backend
 * route = disabled control, never a fake switch.
 */
import type { ReactElement } from "react";
import { IconPower } from "@tabler/icons-react";
import { clusterModel, spendRingDash, type ClusterSpend } from "./engineLogic";

interface Props {
  sandboxActive: boolean;
  sandboxTooltip?: string;
  spend: ClusterSpend | null;
  killswitch: {
    paused: boolean;
    available: boolean;
    onPause: () => void;
    onResume: () => void;
  };
}

export function StatusCluster({ sandboxActive, sandboxTooltip, spend, killswitch }: Props): ReactElement {
  const model = clusterModel({
    sandboxActive,
    spend,
    killAvailable: killswitch.available,
    killPaused: killswitch.paused,
  });
  const arc = spend ? spendRingDash(spend.monthUsd, spend.capUsd) : { dash: 0, gap: 44 };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      {model.showSandbox && (
        <span className="eng-chip" title={sandboxTooltip ?? "Sandbox: loops draft and plan only, nothing executes."}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--warning)", flex: "none" }} />
          Sandbox
        </span>
      )}
      {model.showRing && (
        <span title={model.ringTooltip} style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "default" }}>
          <svg viewBox="0 0 18 18" style={{ width: 17, height: 17, transform: "rotate(-90deg)" }} aria-hidden="true">
            <circle cx="9" cy="9" r="7" fill="none" stroke="var(--border-2)" strokeWidth="2.4" />
            {arc.dash > 0 && (
              <circle
                cx="9" cy="9" r="7" fill="none"
                stroke="var(--ink-2)" strokeWidth="2.4" strokeLinecap="round"
                strokeDasharray={`${arc.dash} ${arc.gap}`}
              />
            )}
          </svg>
          <em style={{ fontStyle: "normal", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-2)" }}>
            {model.ringAmount}
          </em>
        </span>
      )}
      <button
        type="button"
        className={`eng-iconbtn eng-iconbtn--kill${killswitch.paused ? " is-paused" : ""}`}
        title={model.killTooltip}
        aria-label={model.killTooltip}
        disabled={model.killDisabled}
        onClick={() => (killswitch.paused ? killswitch.onResume() : killswitch.onPause())}
      >
        <IconPower size={13} stroke={2} />
      </button>
    </div>
  );
}
