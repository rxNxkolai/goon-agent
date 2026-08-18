import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Ocean — Snorkeling Boo. "Wear + Play + Ground" model.
 *   - worn  : a snorkel mask (oval lens band across the eyes + strap line) and a
 *             short snorkel tube curving up his right side. Drawn over the eyes.
 *   - held  : a small orange starfish he holds off to his side.
 *   - ground: a cool seabed mound with a shell and two wavy seaweed blades.
 *   - gagFx : an exhaled bubble rising near the snorkel + a curious fish that
 *             swims in from the RIGHT, hovers clear of his face, and leaves (idle).
 *   - reactionFx: a small puff of bubbles from the mask (body shake is the global
 *                 `boo-rx-spook`).
 *
 * Boo-space coords (body x≈11..45, y≈6..56; eyes (22,30)/(34,30); mouth y38;
 * feet/tail ~y52..56):
 *   - mask    : glass lens band x16..40 / y26..35, strap line wrapping to the
 *               sides at ~y29, snorkel tube curving up his right side to ~(43,12).
 *   - starfish: held to his side, spanning ~x50..66 / y40..54 (clears x45 edge).
 *   - seabed  : cool sand mound ellipse cx24 cy61 rx40 ry9 with shell + seaweed.
 *
 * Fish hover math: FISH_PATH (x1..18) is translate(28)'d to world x29..46, then
 * the group's scaleX(-1) about origin x30 maps it to x14..31; the keyframe Tx
 * shifts it, so at the hover frames (Tx 38..40) the fish lands at x52..71 — even
 * the smallest Tx (38) keeps min-x = 52 ≥ 46, so it never touches the face.
 */

const TEAL = "rgba(94,240,224,0.75)";
const TEAL_SOFT = "rgba(94,240,224,0.5)";
const TEAL_FILL = "rgba(94,240,224,0.06)";
const GLASS = "rgba(150,225,235,0.28)";
const MASK = "#2C7E8A";
const STAR = "#F2932F";
const STAR_DARK = "#D9781C";
const SEABED = "#CFE3D9";
const SEABED_DARK = "#B9D2C6";

const OCEAN_STYLES = `
@keyframes ocean-bubble {
  0%   { opacity: 0; transform: translate(0,0) scale(0.4); }
  10%  { opacity: 0.9; }
  82%  { opacity: 0.55; }
  100% { opacity: 0; transform: translate(4px,-34px) scale(1); }
}
@keyframes ocean-bubble-sway {
  0%,100% { transform: translateX(0); }
  50%     { transform: translateX(3px); }
}
@keyframes ocean-fish {
  0%   { opacity: 0; transform: translate(74px,2px) scaleX(-1); }
  16%  { opacity: 0.95; }
  40%  { transform: translate(40px,-3px) scaleX(-1); }
  52%  { transform: translate(38px,1px)  scaleX(-1); }
  64%  { transform: translate(40px,-3px) scaleX(-1); }
  86%  { opacity: 0.85; transform: translate(44px,-8px) scaleX(-1); }
  100% { opacity: 0; transform: translate(78px,-34px) scaleX(-1); }
}
@keyframes ocean-puff {
  0%   { opacity: 0; transform: translate(0,0) scale(0.4); }
  18%  { opacity: 0.9; }
  100% { opacity: 0; transform: translate(var(--px,0),var(--py,-18px)) scale(1.1); }
}
@keyframes ocean-weed {
  0%,100% { transform: rotate(-4deg); }
  50%     { transform: rotate(5deg); }
}
.ocean-bubble  { animation: ocean-bubble 5.5s ease-in-out infinite; }
.ocean-sway    { animation: ocean-bubble-sway 2s ease-in-out infinite; }
.ocean-fish    { animation: ocean-fish 14s ease-in-out infinite; transform-origin: 30px 30px; }
.ocean-puff    { animation: ocean-puff 0.85s ease-out both; }
.ocean-weed0   { animation: ocean-weed 4.5s ease-in-out 0s   infinite; transform-origin: 8px 64px; }
.ocean-weed1   { animation: ocean-weed 4.5s ease-in-out 1.1s infinite; transform-origin: 13px 64px; }

/* Hover signature — a BUOYANT BOB: he floats up with a soft underwater squash &
   sway, as if a current lifts him, looping gently. GPU-only, eased. ~660ms. */
@keyframes ocean-hover {
  0%   { transform: translate(0,0) scale(1,1); }
  30%  { transform: translate(1.5px,-4px) scale(1.03,0.97); }
  60%  { transform: translate(-1px,-2px) scale(0.99,1.02); }
  100% { transform: translate(0,0) scale(1,1); }
}
.ocean-hover { transform-origin: 28px 56px;
  animation: ocean-hover 0.66s ease-in-out infinite; }
`;

// Tiny fish silhouette pointing right (flipped via scaleX(-1) to face Boo).
const FISH_PATH = "M16 4 C12 1 5 0 1 4 C5 4 5 4 2 7 C5 4 12 7 16 4 Z M16 4 L18 1 M16 4 L18 7";

/** Snorkel mask + tube — worn over the eyes (front of the face). */
function OceanMask() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.14))" }}>
      {/* glass lens band across the eyes (x16..40 / y26..35), rounded oval */}
      <rect x="16" y="26" width="24" height="9" rx="4.5" fill={GLASS} stroke={MASK} strokeWidth="2" />
      {/* faint glass glint */}
      <path d="M19 28 L24 28" fill="none" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" opacity="0.55" />
      {/* strap line wrapping to the sides at ~y29 */}
      <path d="M16 29 L11 28 M40 29 L45 28" fill="none" stroke={MASK} strokeWidth="2" strokeLinecap="round" />
      {/* short snorkel tube curving up his right side to ~(43,12) */}
      <path d="M40 31 C45 28 46 20 43 12" fill="none" stroke={MASK} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M43 12 L43 9" fill="none" stroke={MASK} strokeWidth="3" strokeLinecap="round" opacity="0.9" />
    </g>
  );
}

/** Small orange starfish Boo holds to his side (~x50..66 / y40..54). Held. */
function OceanStarfish() {
  return (
    <g aria-hidden="true" transform="translate(58 47)" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.16))" }}>
      {/* five rounded arms radiating from center */}
      <path
        d="M0 -8 C2 -3 3 -3 7 -5 C4 -1 4 0 6 4 C2 2 1 2 0 8 C-1 2 -2 2 -6 4 C-4 0 -4 -1 -7 -5 C-3 -3 -2 -3 0 -8 Z"
        fill={STAR}
        stroke={STAR_DARK}
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* a few dots */}
      <circle cx="0" cy="-1" r="0.9" fill={STAR_DARK} opacity="0.7" />
      <circle cx="2.5" cy="1.5" r="0.7" fill={STAR_DARK} opacity="0.6" />
      <circle cx="-2.5" cy="1.5" r="0.7" fill={STAR_DARK} opacity="0.6" />
    </g>
  );
}

/** Cool seabed mound under his feet + shell + two wavy seaweed blades. Ground. */
function OceanSeabed() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.10))" }}>
      <ellipse cx="24" cy="61" rx="40" ry="9" fill={SEABED} />
      {/* slightly darker lower edge */}
      <path d="M-15 63 Q24 71 63 63 Q24 67 -15 63 Z" fill={SEABED_DARK} opacity="0.9" />
      {/* speckle dots */}
      <circle cx="34" cy="62" r="0.9" fill={SEABED_DARK} opacity="0.8" />
      <circle cx="44" cy="63" r="0.7" fill={SEABED_DARK} opacity="0.7" />
      {/* a little shell sitting on the seabed */}
      <g transform="translate(40 58)">
        <path d="M0 5 C-4 5 -5 0 0 -2 C5 0 4 5 0 5 Z" fill="#F4C9C0" stroke="#D98B7E" strokeWidth="0.8" strokeLinejoin="round" />
        <path d="M0 -2 L-2.4 4.2 M0 -2 L0 5 M0 -2 L2.4 4.2" fill="none" stroke="#D98B7E" strokeWidth="0.7" strokeLinecap="round" />
      </g>
      {/* two wavy green seaweed blades on the left of the mound */}
      <path className="ocean-weed0" d="M8 64 C5 58 11 54 8 48 C6 53 10 56 8 64 Z" fill="#5AA77E" stroke="#3F8862" strokeWidth="0.7" strokeLinejoin="round" />
      <path className="ocean-weed1" d="M13 64 C16 59 11 55 13 50 C15 54 11 57 13 64 Z" fill="#6CB78E" stroke="#3F8862" strokeWidth="0.7" strokeLinejoin="round" />
    </g>
  );
}

/** Idle gag: exhaled bubble rising near the snorkel + a curious peeking fish. */
function OceanGag() {
  return (
    <g aria-hidden="true">
      {/* Exhaled bubble — outer rises, inner sways. Origin near the snorkel/mouth. */}
      <g className="ocean-bubble" style={{ transformOrigin: "43px 10px" }}>
        <g className="ocean-sway">
          <circle cx="43" cy="10" r="3.2" fill={TEAL_FILL} stroke={TEAL} strokeWidth="1" />
          <circle cx="41.8" cy="8.8" r="0.9" fill="rgba(200,255,250,0.7)" />
        </g>
      </g>
      {/* Curious fish — swims in from the right, peeks, swims off up-right. */}
      <g className="ocean-fish">
        <path d={FISH_PATH} fill={TEAL_SOFT} stroke={TEAL} strokeWidth="0.8"
              strokeLinecap="round" strokeLinejoin="round" transform="translate(28 28)" />
      </g>
    </g>
  );
}

// Startled puff — small bubbles scattering up-and-out from the mask.
const PUFF: Array<[number, number, number]> = [
  // [endX px, endY px, delay ms]
  [-10, -16,   0],
  [  9, -18,  60],
  [ -4, -22, 120],
  [ 13, -10, 180],
  [ -7,  -8, 240],
  [  3, -24, 300],
];

/** Reaction: a puff of bubbles bursting from around Boo's mask. World-space. */
function OceanPuff() {
  return (
    <g aria-hidden="true">
      {PUFF.map(([px, py, delay], i) => (
        <circle
          key={i}
          className="ocean-puff"
          cx="28"
          cy="30"
          r={2 + (i % 3)}
          fill={TEAL_FILL}
          stroke={TEAL}
          strokeWidth="1"
          style={{
            transformOrigin: "28px 30px",
            animationDelay: `${delay}ms`,
            ["--px" as string]: `${px}px`,
            ["--py" as string]: `${py}px`,
          }}
        />
      ))}
    </g>
  );
}

/** Ocean — snorkeling Boo: mask + starfish over a seabed; bubble puff on click. */
export const ocean: BooThemeConfig = {
  pose: "float",
  worn: <OceanMask />,
  held: <OceanStarfish />,
  ground: <OceanSeabed />,
  gagFx: (phase: BooPhase) => (phase === "idle" ? <OceanGag /> : null),
  reactionFx: <OceanPuff />,
  reactionClass: "boo-rx-spook",
  hoverClass: "ocean-hover",
  styles: OCEAN_STYLES,
};
