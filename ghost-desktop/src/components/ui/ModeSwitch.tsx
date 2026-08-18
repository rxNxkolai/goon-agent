/**
 * ModeSwitch — a calm segmented control for Simple / Dev / Your Own.
 *
 * Two real effects, no vapor:
 *  1. Sets UI density (useVanceMode) — how much detail the UI reveals.
 *  2. Sets the *real* autonomy_mode that useChat sends to /chat, via the
 *     shared mapping in lib/autonomy. Simple → ASK_ALWAYS, Dev → AUTO_MEDIUM,
 *     Your Own → POWER. The backend risk_engine consumes this; high-risk and
 *     payments STILL pause/block in every mode (risk_engine invariant), so
 *     "Your Own" is looser, never unsafe.
 *
 * The little caption under the control states, in plain words, what the chosen
 * mode actually does — so the toggle is never a control that pretends.
 */

import { useVanceMode, MODE_LABEL, type VanceUiMode } from "../../hooks/useVanceMode";
import { applyAutonomyForMode, autonomyForMode, autonomyLabel } from "../../lib/autonomy";

const ORDER: VanceUiMode[] = ["simple", "dev", "your_own"];

export function ModeSwitch({ compact = false }: { compact?: boolean }) {
  const { mode, backendMode, setMode } = useVanceMode();

  // Pick a mode: set UI density AND persist the real autonomy_mode it maps to.
  const choose = (m: VanceUiMode) => {
    setMode(m);
    applyAutonomyForMode(m);
  };

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 5 }}>
      <div
        role="tablist"
        aria-label="Mode"
        style={{
          display: "inline-flex",
          padding: 2,
          gap: 2,
          background: "var(--bg-2)",
          border: "0.5px solid var(--border)",
          borderRadius: "var(--r-control)",
        }}
      >
        {ORDER.map((m) => {
          const on = mode === m;
          return (
            <button
              key={m}
              role="tab"
              aria-selected={on}
              onClick={() => choose(m)}
              title={`${MODE_LABEL[m]} — ${autonomyLabel(autonomyForMode(m))}${backendMode === m ? " · active" : ""}`}
              className="v-focus"
              style={{
                padding: compact ? "3px 9px" : "4px 11px",
                borderRadius: "calc(var(--r-control) - 2px)",
                border: "none",
                background: on ? "var(--surface)" : "transparent",
                color: on ? "var(--ink)" : "var(--ink-3)",
                fontFamily: "var(--font-ui)",
                fontSize: 11.5,
                fontWeight: on ? 500 : 400,
                cursor: "pointer",
                transition: "background var(--dur-1) var(--ease), color var(--dur-1) var(--ease)",
              }}
            >
              {MODE_LABEL[m]}
            </button>
          );
        })}
      </div>
      {/* Honest caption: what the active mode actually does to autonomy. */}
      {!compact && (
        <span
          style={{
            fontFamily: "var(--font-ui)",
            fontSize: 10.5,
            color: "var(--ink-4)",
            paddingLeft: 2,
            lineHeight: 1.3,
          }}
        >
          {autonomyLabel(autonomyForMode(mode))}
        </span>
      )}
    </div>
  );
}
