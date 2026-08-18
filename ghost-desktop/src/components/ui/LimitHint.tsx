/**
 * LimitHint - a small, honest "this uses more of your limit" label.
 *
 * Why it exists: some features run several model calls (multi-agent teams, live
 * visualization, computer use, voice). When a user turns one of those on, this
 * tells them plainly that it will use their rate limit and budget faster, with a
 * one-line tooltip explaining WHY. It never blames the user and never invents a
 * number.
 *
 * House style: muted Geist Mono, small, neutral. Ochre is RESERVED for trust and
 * approval cues, so it is deliberately NOT used here. Colors come from the muted
 * ink/border tokens, the same ones the eyebrow/receipt labels use.
 *
 * Copy selection is a pure function (limitHintCopy) so it can be unit-tested
 * under the node-only vitest suite; the component is verified via build.
 */

import type { ReactNode } from "react";

export type LimitIntensity = "light" | "moderate" | "heavy";

export interface LimitHintCopy {
  /** The short inline label, e.g. "Uses more of your limit". */
  label: string;
  /** Plain-language reason shown in the tooltip. */
  why: string;
}

/**
 * Map an intensity to honest, plain copy. Kept pure (no React, no DOM) so the
 * wording is testable and consistent everywhere a hint appears.
 *
 * @param intensity  how much heavier the feature is. Defaults to "moderate".
 * @param reason     optional caller-specific "why" that overrides the default
 *                   explanation. Useful when a control has a more precise cause
 *                   (e.g. "Each voice turn is another model call.").
 */
export function limitHintCopy(
  intensity: LimitIntensity = "moderate",
  reason?: string,
): LimitHintCopy {
  const label =
    intensity === "light"
      ? "Uses a bit more"
      : intensity === "heavy"
      ? "Uses noticeably more"
      : "Uses more of your limit";

  const why =
    reason && reason.trim()
      ? reason.trim()
      : intensity === "light"
      ? "This makes a few extra model calls, which uses your rate limit and budget a little faster."
      : intensity === "heavy"
      ? "Running several agents with live visualization means many more model calls, which uses your rate limit and budget noticeably faster."
      : "This makes more model calls, which uses your rate limit and budget faster.";

  return { label, why };
}

/**
 * Inline limit hint. Renders as a small muted pill with a "why" tooltip on
 * hover and focus. Accessible: the reason is exposed via title + aria-label so
 * assistive tech reads it even without the visual tooltip.
 */
export function LimitHint({
  intensity = "moderate",
  reason,
  label,
  className,
  style,
}: {
  intensity?: LimitIntensity;
  /** Override the default tooltip explanation with a control-specific one. */
  reason?: string;
  /** Override the default short label. */
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}): ReactNode {
  const copy = limitHintCopy(intensity, reason);
  const shown = label ?? copy.label;

  return (
    <span
      className={`limit-hint${className ? ` ${className}` : ""}`}
      tabIndex={0}
      aria-label={`${shown}. ${copy.why}`}
      style={{
        // tooltip anchor
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        // muted Geist Mono, small, neutral. No ochre. Contrast bumped so the
        // label is clearly legible against bg-2 (ink-2, not the too-faint ink-3).
        fontFamily: "var(--font-mono)",
        fontSize: 10,
        letterSpacing: "0.04em",
        lineHeight: 1.2,
        color: "var(--ink-2)",
        background: "var(--bg-2)",
        border: "0.5px solid var(--border-2)",
        borderRadius: 999,
        padding: "2px 8px",
        whiteSpace: "nowrap",
        cursor: "help",
        ...style,
      }}
    >
      {/* tiny meter glyph, decorative; meaning lives in the text */}
      <span
        aria-hidden
        style={{
          display: "inline-flex",
          alignItems: "flex-end",
          gap: 1,
          height: 8,
        }}
      >
        <span style={{ width: 2, height: 3, background: "var(--ink-3)", borderRadius: 1 }} />
        <span style={{ width: 2, height: 5, background: "var(--ink-3)", borderRadius: 1 }} />
        <span style={{ width: 2, height: 8, background: "var(--ink-2)", borderRadius: 1 }} />
      </span>
      <span>{shown}</span>

      {/* Visual tooltip on hover/focus. CSS-only via the sibling :hover/:focus
          rule injected once below. Kept inside the anchor so it positions to it. */}
      <span className="limit-hint__tip" role="tooltip">
        {copy.why}
      </span>
    </span>
  );
}

/**
 * One-time style injection for the visual tooltip. Importing this module is
 * enough; it is idempotent and a no-op outside the browser (tests/SSR).
 */
function injectLimitHintStyles() {
  if (typeof document === "undefined") return;
  const id = "limit-hint-styles";
  if (document.getElementById(id)) return;
  const el = document.createElement("style");
  el.id = id;
  el.textContent = `
    .limit-hint__tip {
      position: absolute;
      bottom: calc(100% + 7px);
      left: 50%;
      transform: translateX(-50%) translateY(3px);
      width: max-content;
      max-width: 240px;
      white-space: normal;
      text-align: left;
      font-family: var(--font-ui);
      font-size: 11.5px;
      letter-spacing: 0;
      line-height: 1.45;
      color: var(--ink);
      background: var(--surface);
      border: 0.5px solid var(--border-2);
      border-radius: var(--r-card, 10px);
      box-shadow: var(--shadow-pop, 0 8px 24px rgba(0,0,0,0.16));
      padding: 8px 11px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease, transform 120ms ease;
      z-index: 60;
    }
    .limit-hint:hover > .limit-hint__tip,
    .limit-hint:focus > .limit-hint__tip,
    .limit-hint:focus-within > .limit-hint__tip {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
    .limit-hint:focus-visible {
      outline: 2px solid var(--ink-4);
      outline-offset: 2px;
    }
  `;
  document.head.appendChild(el);
}

injectLimitHintStyles();
