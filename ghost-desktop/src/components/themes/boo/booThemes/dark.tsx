import type { ReactElement } from "react";
import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Dark — minimal, plain dark theme. "Wear + Play + Ground" model.
 *   - worn  : none.
 *   - held  : a tiny raised hand nub at his side (for the wave).
 *   - ground: a soft shadow disc — a faint flat ellipse under his feet.
 *   - gagFx : one tiny sparkle beside his head (idle).
 *   - reactionFx: click → a small raised hand + motion arcs waving (body sway is
 *             the global `boo-rx-wave`).
 *
 * Coordinate reasoning (Boo-space; body x≈11..45, y≈6..56; head top ~y6):
 *   - hand nub : a small rounded knob at his right side, ~x46 y40.
 *   - shadow   : faint flat ellipse cx28 cy61 rx18 ry3, rgba(0,0,0,0.18).
 *   - sparkle  : a tiny 4-point glint beside the head (~x44, y6).
 *   - wave     : the hand + two motion arcs sweeping at his side (~x46, y36).
 */

const DARK_STYLES = `
@keyframes dark-twinkle {
  0%, 100% { opacity: 0; transform: scale(0.5); }
  50%      { opacity: 0.85; transform: scale(1); }
}
@keyframes dark-wave {
  0%   { opacity: 0; transform: rotate(0deg); }
  15%  { opacity: 1; }
  30%  { transform: rotate(16deg); }
  55%  { transform: rotate(-10deg); }
  80%  { transform: rotate(10deg); }
  100% { opacity: 0; transform: rotate(0deg); }
}
.dark-twinkle { animation: dark-twinkle 3.2s ease-in-out infinite; transform-origin: 44px 6px; }
.dark-wave    { animation: dark-wave 0.95s ease-in-out both; transform-origin: 46px 44px; }

/* Hover signature — a friendly GREET PERK: he hops up to attention and gives a
   small eager nod (the raised hand nub bobbing), looping. Minimal + warm, in
   keeping with the plain dark theme. GPU-only, eased. ~520ms. */
@keyframes dark-hover {
  0%   { transform: translateY(0) rotate(0deg); }
  35%  { transform: translateY(-3.5px) rotate(2.5deg); }
  62%  { transform: translateY(-1.5px) rotate(-1.5deg); }
  100% { transform: translateY(0) rotate(0deg); }
}
.dark-hover { transform-origin: 28px 54px;
  animation: dark-hover 0.52s var(--ease, cubic-bezier(0.34,1.4,0.6,1)) infinite; }
`;

/** Tiny raised hand nub at his side (~x46 y40). Held-front, for the wave. */
function DarkHand(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.16))" }}>
      <circle cx="46" cy="40" r="3.2" fill="var(--boo-tint, var(--accent))" stroke="rgba(0,0,0,0.12)" strokeWidth="0.8" />
    </g>
  );
}

/** Soft shadow disc under his feet. Static behind the body. */
function DarkShadow(): ReactElement {
  return (
    <g aria-hidden="true">
      <ellipse cx="28" cy="61" rx="18" ry="3" fill="rgba(0,0,0,0.18)" />
    </g>
  );
}

/** Idle gag: one tiny sparkle twinkling beside Boo's head (~x44,y6). */
function darkGag(phase: BooPhase): ReactElement | null {
  if (phase !== "idle") return null;
  return (
    <g aria-hidden="true" className="dark-twinkle">
      <path d="M44 1 L45.4 4.6 L49 6 L45.4 7.4 L44 11 L42.6 7.4 L39 6 L42.6 4.6 Z"
            fill="var(--boo-tint, var(--accent))" opacity="0.9" />
    </g>
  );
}

/** Reaction: a small raised hand + two motion arcs waving at his side. */
const darkReaction: ReactElement = (
  <g aria-hidden="true" className="dark-wave">
    {/* the waving hand */}
    <circle cx="48" cy="36" r="3.6" fill="var(--boo-tint, var(--accent))" />
    {/* motion arcs trailing the wave */}
    <path d="M53 32 Q56 35 54 39" fill="none" stroke="var(--boo-tint, var(--accent))"
          strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
    <path d="M55 30 Q59 35 56 41" fill="none" stroke="var(--boo-tint, var(--accent))"
          strokeWidth="1.4" strokeLinecap="round" opacity="0.45" />
  </g>
);

/** Dark — minimal; friendly wave on a soft shadow disc. */
export const dark: BooThemeConfig = {
  pose: "float",
  held: <DarkHand />,
  ground: <DarkShadow />,
  gagFx: darkGag,
  reactionFx: darkReaction,
  reactionClass: "boo-rx-wave",
  hoverClass: "dark-hover",
  styles: DARK_STYLES,
};
