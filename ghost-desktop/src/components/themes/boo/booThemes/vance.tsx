import type { ReactElement } from "react";
import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Vance — the blank-canvas snoop. Minimal, clean, restrained. "Wear + Play +
 * Ground" model.
 *   - worn  : none.
 *   - held  : a tiny magnifier he peers through, held to his side — a thin ring,
 *             handle, and a glass glint. Subtle.
 *   - ground: a soft shadow line — a very faint flat ellipse under his feet. No
 *             scenery.
 *   - gagFx : a faint "?" above his head, low opacity, fading in and out (he's
 *             snooping at the empty canvas).
 *   - reactionFx: click → an expanding poof ring as he vanishes (body shrink is
 *             the global `boo-rx-caught`).
 *
 * Coordinate reasoning (Boo-space; body x≈11..45, y≈6..56; head top ~y6):
 *   - magnifier: ring + handle at his right side, x46..62 / y30..46 (small).
 *   - shadow   : faint flat ellipse cx28 cy61 rx20 ry3, rgba(0,0,0,0.10).
 *   - "?"      : centered above the head (x28, y~-4), slow fade pulse, var(--ink).
 *   - poof     : a thin ring expanding from the body center (x28, y30).
 */

const VANCE_STYLES = `
@keyframes vance-snoop {
  0%, 12%  { opacity: 0; transform: translateY(2px) scale(0.9); }
  30%      { opacity: 0.42; transform: translateY(0) scale(1); }
  58%      { opacity: 0.42; transform: translateY(0) scale(1); }
  78%      { opacity: 0; transform: translateY(-3px) scale(1.04); }
  100%     { opacity: 0; transform: translateY(-3px) scale(1.04); }
}
@keyframes vance-poof {
  0%   { opacity: 0.4; transform: scale(0.3); }
  60%  { opacity: 0.28; }
  100% { opacity: 0; transform: scale(2.3); }
}
.vance-snoop { animation: vance-snoop 5.5s ease-in-out infinite; transform-origin: 28px -6px; }
.vance-poof  { animation: vance-poof 0.7s ease-out both; transform-origin: 28px 30px; }
`;

/**
 * Hover signature — the snoop PERKS UP: an eager little hop + a curious tilt as
 * he leans in toward the cursor (raising the held magnifier with him), gently
 * looping while hovered. GPU-only (transform), eased. ~620ms loop.
 */
const VANCE_HOVER = `
@keyframes vance-hover {
  0%   { transform: translateY(0) rotate(0deg) scale(1); }
  30%  { transform: translateY(-3px) rotate(-3deg) scale(1.03); }
  60%  { transform: translateY(-1.5px) rotate(-1.5deg) scale(1.02); }
  100% { transform: translateY(0) rotate(0deg) scale(1); }
}
.vance-hover { transform-origin: 28px 54px;
  animation: vance-hover 0.62s var(--ease, cubic-bezier(0.34,1.4,0.6,1)) infinite; }
`;

/** Tiny magnifier held to his side (x46..62 / y30..46). Subtle, monochrome. */
function VanceMagnifier(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.12))" }}>
      {/* glass ring */}
      <circle cx="51" cy="35" r="6" fill="rgba(255,255,255,0.06)" stroke="var(--ink)" strokeWidth="2" />
      {/* handle */}
      <path d="M55.4 39.4 L60 44" fill="none" stroke="var(--ink)" strokeWidth="2.4" strokeLinecap="round" />
      {/* glass glint */}
      <path d="M48 33 L50 31" fill="none" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" opacity="0.6" />
    </g>
  );
}

/** Soft shadow line under his feet — minimal, no scenery. Static behind body. */
function VanceShadow(): ReactElement {
  return (
    <g aria-hidden="true">
      <ellipse cx="28" cy="61" rx="20" ry="3" fill="rgba(0,0,0,0.10)" />
    </g>
  );
}

/** Idle gag: a faint, slowly-pulsing "?" above Boo's head — "what's this?". */
function VanceSnoop(): ReactElement {
  return (
    <g aria-hidden="true">
      <text
        className="vance-snoop"
        x="28"
        y="-4"
        textAnchor="middle"
        fontSize="14"
        fontWeight={700}
        fill="var(--ink)"
        style={{ transformOrigin: "28px -6px" }}
      >
        ?
      </text>
    </g>
  );
}

/** Reaction: a thin ring expanding outward from Boo's center as he poofs away. */
function VancePoof(): ReactElement {
  return (
    <g aria-hidden="true">
      <circle
        className="vance-poof"
        cx="28"
        cy="30"
        r="14"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2"
        style={{ transformOrigin: "28px 30px" }}
      />
    </g>
  );
}

/** Vance — snooping with a magnifier on a soft shadow; caught + poof on click. */
export const vance: BooThemeConfig = {
  pose: "float",
  held: <VanceMagnifier />,
  ground: <VanceShadow />,
  gagFx: (phase: BooPhase) => (phase === "idle" ? <VanceSnoop /> : null),
  reactionFx: <VancePoof />,
  reactionClass: "boo-rx-caught",
  hoverClass: "vance-hover",
  hoverStyles: VANCE_HOVER,
  styles: VANCE_STYLES,
};
