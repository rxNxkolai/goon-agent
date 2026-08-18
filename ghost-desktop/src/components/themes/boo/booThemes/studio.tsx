import type { ReactElement } from "react";
import { SketchPad } from "../booProps";
import type { BooThemeConfig } from "./types";
import type { BooPhase } from "../BooScene";

/**
 * Studio — Artist Boo. "Wear + Play + Ground" model.
 *   - worn  : a terracotta beret tilted on his dome, with a little stem/nub on
 *             top.
 *   - held  : a SketchPad in front + a small pencil near his hand.
 *   - ground: a paint-splatter mat under his feet, with colorful paint dots.
 *   - gagFx : a lightbulb "idea" blinks just over his crown on a looping pulse.
 *   - reactionFx: click → a proud "V" / spark burst above the pad (body jump is
 *             the global `boo-rx-reveal`).
 *
 * Coordinate reasoning (Boo-space; head crown ~x28,y6; dome x≈8..40 along y0..10):
 *   - beret  : soft disc sitting at an angle across x8..40 @ y0..10, nub at top.
 *   - pad    : held lower-front, translate(13 38) scale(0.86); pencil near hand.
 *   - mat    : rounded rect x-6..58 / y58..70 (neutral), paint dots scattered.
 *   - bulb   : translated to (28,-9) so its screw-base lands at world y≈2 — just
 *              over the crown. The studio-spark keyframe hardcodes that translate.
 */

const BERET = "#C24E2A";
const BERET_DARK = "#9C3D20";
const MAT = "#D7D0C2";
const MAT_DARK = "#BDB5A4";

/** Tilted terracotta beret — worn ON the head dome (front of the face). */
function StudioWorn(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.14))" }}>
      {/* soft disc cap sitting at an angle across the dome (x8..40 @ y0..10) */}
      <path d="M9 8 C9 1 19 -2 26 -1 C35 0 40 4 39 8 C38 11 30 11 22 10.5 C15 10 9 11 9 8 Z"
            fill={BERET} stroke={BERET_DARK} strokeWidth="1.4" strokeLinejoin="round" />
      {/* brim shadow line where it meets the head */}
      <path d="M11 9 Q24 12 38 8" fill="none" stroke={BERET_DARK} strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
      {/* little stem/nub on top */}
      <path d="M22 -1 L21 -5" fill="none" stroke={BERET_DARK} strokeWidth="2" strokeLinecap="round" />
      <circle cx="21" cy="-5.5" r="1.4" fill={BERET} stroke={BERET_DARK} strokeWidth="1" />
    </g>
  );
}

/** Small pencil near Boo's hand — accompanies the held SketchPad. Held-front. */
function StudioPencil(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.14))" }}>
      {/* shaft */}
      <path d="M40 52 L49 44" stroke="#E8B23A" strokeWidth="3" strokeLinecap="round" />
      {/* tip */}
      <path d="M40 52 L37.5 54.5 L41 53.5 Z" fill="#3A2E22" />
      {/* eraser end */}
      <path d="M48.5 44.5 L50.5 42.5" stroke="#E07A5F" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

/** SketchPad + pencil — held in front of Boo. */
function StudioHeld(): ReactElement {
  return (
    <g aria-hidden="true">
      <SketchPad transform="translate(13 38) scale(0.86)" />
      <StudioPencil />
    </g>
  );
}

/** Paint-splatter mat under his feet (x-6..58 / y58..70). Static behind body. */
function StudioMat(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.12))" }}>
      <rect x="-6" y="58" width="64" height="12" rx="5" fill={MAT} />
      <rect x="-2" y="60.5" width="56" height="7" rx="3" fill="none" stroke={MAT_DARK} strokeWidth="1" opacity="0.8" />
      {/* scattered colorful paint dots */}
      <circle cx="4" cy="63" r="1.6" fill="#E8533A" opacity="0.9" />
      <circle cx="16" cy="66" r="1.2" fill="#2F8FD6" opacity="0.9" />
      <circle cx="28" cy="62" r="1.8" fill="#F2B43A" opacity="0.9" />
      <circle cx="40" cy="66" r="1.3" fill="#4FA64F" opacity="0.9" />
      <circle cx="50" cy="63" r="1.5" fill="#E8533A" opacity="0.75" />
      <circle cx="34" cy="67" r="0.9" fill="#2F8FD6" opacity="0.7" />
      <circle cx="10" cy="67" r="0.9" fill="#F2B43A" opacity="0.7" />
    </g>
  );
}

/** Idea spark — a lightbulb that blinks on just over Boo's head crown, looping. */
function studioGag(phase: BooPhase): ReactElement | null {
  if (phase !== "idle") return null;
  return (
    <g aria-hidden="true" className="studio-spark" transform="translate(28 -9)">
      {/* glow halo */}
      <circle cx="0" cy="2" r="11" fill="var(--boo-tint, var(--accent))" opacity="0.24" />
      {/* bulb glass */}
      <path d="M0 -8 C-5 -8 -8 -4.5 -8 -0.5 C-8 2.5 -6 4.5 -4.5 6 L4.5 6 C6 4.5 8 2.5 8 -0.5 C8 -4.5 5 -8 0 -8 Z"
            fill="var(--boo-tint, var(--accent))" opacity="0.4"
            stroke="var(--boo-tint, var(--accent))" strokeWidth="1.8" strokeLinejoin="round" />
      {/* screw base */}
      <path d="M-4 8 L4 8 M-3.5 11 L3.5 11" stroke="var(--boo-tint, var(--accent))"
            strokeWidth="1.6" strokeLinecap="round" />
      {/* filament "!" */}
      <path d="M0 -3.5 L0 1" stroke="var(--boo-tint, var(--accent))" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="0" cy="3.4" r="1" fill="var(--boo-tint, var(--accent))" />
    </g>
  );
}

/** Proud burst — a hand-drawn "V" with little spark rays pops above the pad. */
const studioReaction: ReactElement = (
  <g aria-hidden="true" className="studio-vpop" transform="translate(28 -8)">
    <path d="M-11 -8 C-8 -8 -4 2 0 9 C4 2 8 -8 11 -8"
          fill="none" stroke="var(--boo-tint, var(--accent))" strokeWidth="2.4"
          strokeLinecap="round" strokeLinejoin="round" />
    <path d="M-15 -10 L-18 -13 M0 -12 L0 -16 M15 -10 L18 -13"
          stroke="var(--boo-tint, var(--accent))" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
  </g>
);

const STYLES = `
@keyframes studio-spark {
  0%   { opacity: 0; transform: translate(28px, -9px) scale(0.4); }
  10%  { opacity: 1; transform: translate(28px, -9px) scale(1.12); }
  18%  { opacity: 1; transform: translate(28px, -9px) scale(1); }
  40%  { opacity: 1; transform: translate(28px, -9px) scale(1); }
  50%  { opacity: 0; transform: translate(28px, -9px) scale(0.85); }
  100% { opacity: 0; transform: translate(28px, -9px) scale(0.85); }
}
.studio-spark { transform-box: fill-box; transform-origin: center;
  animation: studio-spark 4.5s ease-in-out infinite; }
@keyframes studio-vpop {
  0%   { opacity: 0; transform: translate(28px, -8px) scale(0.5); }
  40%  { opacity: 1; transform: translate(28px, -8px) scale(1.15); }
  70%  { opacity: 1; transform: translate(28px, -8px) scale(1); }
  100% { opacity: 0; transform: translate(28px, -8px) scale(0.85); }
}
.studio-vpop { transform-box: fill-box; transform-origin: center;
  animation: studio-vpop 0.9s cubic-bezier(0.34,1.5,0.6,1) both; }
`;

/**
 * Hover signature — a PAINTBRUSH DAB: he dips forward-and-down with a small wrist
 * tilt (pencil/pad in hand following), as if dabbing at the canvas, then settles
 * — looping. GPU-only (transform), eased. ~560ms.
 */
const STUDIO_HOVER = `
@keyframes studio-hover {
  0%   { transform: rotate(0deg) translate(0,0); }
  35%  { transform: rotate(5deg) translate(2px,2.5px); }
  55%  { transform: rotate(3deg) translate(1px,1px); }
  100% { transform: rotate(0deg) translate(0,0); }
}
.studio-hover { transform-origin: 40px 48px;
  animation: studio-hover 0.56s var(--ease, cubic-bezier(0.34,1.4,0.6,1)) infinite; }
`;

/** Studio — beret + sketchpad/pencil on a splatter mat; idea spark. */
export const studio: BooThemeConfig = {
  pose: "float",
  worn: <StudioWorn />,
  held: <StudioHeld />,
  ground: <StudioMat />,
  gagFx: studioGag,
  reactionFx: studioReaction,
  reactionClass: "boo-rx-reveal",
  hoverClass: "studio-hover",
  hoverStyles: STUDIO_HOVER,
  styles: STYLES,
};
