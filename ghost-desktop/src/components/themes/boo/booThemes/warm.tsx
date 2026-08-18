import { Shades } from "../booProps";
import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Warm — Beach Boo. "Wear + Play + Ground" model.
 *   - worn  : swim trunks (band across his lower body) + Shades over the eyes.
 *   - held  : a beach ball he leans on, off to his right side.
 *   - ground: a soft sand mound under his feet with a couple speckles + a shell.
 *   - gagFx : a few tanning/dozing "z"s drifting up-right from his head (idle).
 *   - reactionFx: on click his shades pop off + a couple red "ow" sparkles
 *                 (body jump is the global `boo-rx-sunburn`).
 *
 * Boo-space coords (body x≈11..45, y≈6..56; eyes (22,30)/(34,30); mouth y38;
 * feet/tail ~y52..56):
 *   - trunks : aqua band x12..44 / y45..55, waistband line at y46, center
 *              V-notch at the bottom (~x26..30, y55), one thin white side stripe.
 *   - ball   : right side, cx56 cy46 r10 (clears the body's x45 edge).
 *   - sand   : ellipse cx24 cy61 rx40 ry9, darker lower edge, shell sitting on it.
 */

const TRUNK_AQUA = "#1FB6C9";
const TRUNK_DARK = "#178EA0";
const SAND = "#E6D2A6";
const SAND_DARK = "#D9C08A";

const WARM_STYLES = `
@keyframes warm-zzz {
  0%   { opacity: 0; transform: translate(0,0) scale(0.7); }
  18%  { opacity: 0.9; }
  72%  { opacity: 0.4; }
  100% { opacity: 0; transform: translate(14px,-30px) scale(1.05); }
}
@keyframes warm-shadefly-l {
  0%   { opacity: 0; transform: translate(0,0) rotate(0deg); }
  15%  { opacity: 0.95; }
  100% { opacity: 0; transform: translate(-26px,-42px) rotate(-130deg); }
}
@keyframes warm-shadefly-r {
  0%   { opacity: 0; transform: translate(0,0) rotate(0deg); }
  15%  { opacity: 0.95; }
  100% { opacity: 0; transform: translate(24px,-48px) rotate(120deg); }
}
@keyframes warm-owpop {
  0%   { opacity: 0; transform: translate(0,0) scale(0.5); }
  30%  { opacity: 0.95; transform: translate(0,-3px) scale(1); }
  100% { opacity: 0; transform: translate(0,-9px) scale(1.1); }
}
.warm-z0 { animation: warm-zzz 4s ease-out 0s   infinite; }
.warm-z1 { animation: warm-zzz 4s ease-out 1.3s infinite; }
.warm-z2 { animation: warm-zzz 4s ease-out 2.6s infinite; }
.warm-lens-l { animation: warm-shadefly-l 0.9s ease-out both; transform-origin: 30px 30px; }
.warm-lens-r { animation: warm-shadefly-r 0.9s ease-out both; transform-origin: 30px 30px; }
.warm-ow0 { animation: warm-owpop 0.85s ease-out 0.1s both; transform-origin: center; transform-box: fill-box; }
.warm-ow1 { animation: warm-owpop 0.85s ease-out 0.28s both; transform-origin: center; transform-box: fill-box; }

/* Hover signature — a COZY LEAN: he relaxes and leans toward the beach ball he's
   propped on, settling deeper with a slow content sway (shades + trunks along
   for the ride). Looping, eased, GPU-only — unhurried, ~840ms. */
@keyframes warm-hover {
  0%   { transform: rotate(0deg) translate(0,0); }
  40%  { transform: rotate(5deg) translate(2px,1px); }
  72%  { transform: rotate(3.5deg) translate(1.5px,0.5px); }
  100% { transform: rotate(0deg) translate(0,0); }
}
.warm-hover { transform-origin: 44px 52px;
  animation: warm-hover 0.84s ease-in-out infinite; }
`;

/** Swim trunks + Shades — worn ON the body (front of the face). */
function WarmWorn() {
  return (
    <g aria-hidden="true">
      {/* Swim trunks: aqua band across the lower body (x12..44 / y45..55) with a
          waistband line, a center V-notch between the legs, and one white side
          stripe. Painted in front so it sits ON the body. */}
      <g style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.12))" }}>
        <path
          d="M12 46 L44 46 L44 50 Q40 56 35 55 L31 55 L28 52 L25 55 L21 55 Q16 56 12 50 Z"
          fill={TRUNK_AQUA}
          stroke={TRUNK_DARK}
          strokeWidth="1"
          strokeLinejoin="round"
        />
        {/* waistband line */}
        <path d="M12 47 L44 47" fill="none" stroke="#0F6F7D" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
        {/* thin white side stripe down the right leg */}
        <path d="M38 48 L37 54" fill="none" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
      </g>
      {/* Shades — already authored to sit over the eyes. */}
      <Shades />
    </g>
  );
}

/** Beach ball Boo leans on — off to his right side (cx56 cy46 r10). Held. */
function WarmBeachBall() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.16))" }}>
      {/* white sphere */}
      <circle cx="56" cy="46" r="10" fill="#FBF7EF" stroke="rgba(0,0,0,0.12)" strokeWidth="1" />
      {/* curved colored panels (wedges) meeting at the top pole (56,36) */}
      <path d="M56 36 A10 10 0 0 1 65 41 L56 46 Z" fill="#E8533A" opacity="0.92" />
      <path d="M65 41 A10 10 0 0 1 62 54 L56 46 Z" fill="#F2B43A" opacity="0.92" />
      <path d="M62 54 A10 10 0 0 1 50 54 L56 46 Z" fill="#1FB6C9" opacity="0.92" />
      <path d="M50 54 A10 10 0 0 1 56 36 L56 46 Z" fill="#E8533A" opacity="0.55" />
      {/* small white highlight */}
      <circle cx="52.5" cy="42" r="2.2" fill="#ffffff" opacity="0.8" />
    </g>
  );
}

/** Sand mound under his feet (ellipse cx24 cy61 rx40 ry9) + speckles + shell. */
function WarmSand() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.10))" }}>
      <ellipse cx="24" cy="61" rx="40" ry="9" fill={SAND} />
      {/* slightly darker lower edge */}
      <path d="M-15 63 Q24 71 63 63 Q24 67 -15 63 Z" fill={SAND_DARK} opacity="0.9" />
      {/* speckle dots */}
      <circle cx="6" cy="62" r="0.9" fill={SAND_DARK} opacity="0.8" />
      <circle cx="40" cy="63" r="0.8" fill={SAND_DARK} opacity="0.8" />
      <circle cx="20" cy="64" r="0.7" fill={SAND_DARK} opacity="0.7" />
      {/* a little shell sitting on the mound */}
      <g transform="translate(46 58)">
        <path d="M0 5 C-4 5 -5 0 0 -2 C5 0 4 5 0 5 Z" fill="#F4C9C0" stroke="#D98B7E" strokeWidth="0.8" strokeLinejoin="round" />
        <path d="M0 -2 L-2.4 4.2 M0 -2 L0 5 M0 -2 L2.4 4.2" fill="none" stroke="#D98B7E" strokeWidth="0.7" strokeLinecap="round" />
      </g>
    </g>
  );
}

/** Dozing/tanning "z" glyphs drifting up-right from Boo's head. World-space. */
function WarmZzz() {
  return (
    <g aria-hidden="true">
      <text className="warm-z0" x="40" y="2" fontSize="11" fontStyle="italic"
            fontWeight={700} fill="rgba(255,170,90,0.9)" style={{ transformOrigin: "40px 2px" }}>z</text>
      <text className="warm-z1" x="45" y="-8" fontSize="9" fontStyle="italic"
            fontWeight={700} fill="rgba(255,170,90,0.85)" style={{ transformOrigin: "45px -8px" }}>z</text>
      <text className="warm-z2" x="50" y="-18" fontSize="13" fontStyle="italic"
            fontWeight={700} fill="rgba(255,170,90,0.8)" style={{ transformOrigin: "50px -18px" }}>z</text>
    </g>
  );
}

/** Click reaction: shades fling off his face + a couple red "ow" sparkles. */
function WarmSunburnFx() {
  return (
    <g aria-hidden="true">
      {/* two lens quads mirroring the worn Shades (~x18..46, y22) flinging off */}
      <path className="warm-lens-l" d="M18 22 L29 21 L27.5 30 L19.5 30 Z"
            fill="#2a2536" stroke="rgba(255,170,90,0.95)" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" />
      <path className="warm-lens-r" d="M34 21 L45 22 L43.5 30 L35.5 30 Z"
            fill="#2a2536" stroke="rgba(255,170,90,0.95)" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" />
      {/* red blush "ow" sparkles popping off his cheeks */}
      <g className="warm-ow0">
        <path d="M16 36 L17.4 38.6 L20 40 L17.4 41.4 L16 44 L14.6 41.4 L12 40 L14.6 38.6 Z" fill="#EC5B5B" opacity="0.9" />
      </g>
      <g className="warm-ow1">
        <path d="M40 36 L41.4 38.6 L44 40 L41.4 41.4 L40 44 L38.6 41.4 L36 40 L38.6 38.6 Z" fill="#EC5B5B" opacity="0.9" />
      </g>
    </g>
  );
}

/** Warm — Beach Boo in trunks + shades, leaning on a beach ball on sand. */
export const warm: BooThemeConfig = {
  pose: "float",
  worn: <WarmWorn />,
  held: <WarmBeachBall />,
  ground: <WarmSand />,
  gagFx: (phase: BooPhase) => (phase === "idle" ? <WarmZzz /> : null),
  reactionFx: <WarmSunburnFx />,
  reactionClass: "boo-rx-sunburn",
  hoverClass: "warm-hover",
  styles: WARM_STYLES,
};
