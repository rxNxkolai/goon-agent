import { Telescope } from "../booProps";
import type { BooThemeConfig } from "./types";

/**
 * Cosmic — Astronomer Boo. He WEARS space goggles (two glassy lenses over his
 * eyes, joined by a bridge + side straps, tiny head antenna), HOLDS a telescope
 * raked up toward the sky, and STANDS ON a grey moon-rock / crater mound. While
 * idle a few tiny stars twinkle close around him + a sparkle catches the lens.
 * Click → a little comet streaks in and bonks his head.
 *
 * The big sky atmosphere (drifting UFO, constellations, the Vance "V") is
 * FULL-SCREEN and lives in CosmicPersonality — Boo merely looks up at it. We do
 * NOT draw the sky here.
 *
 * Boo-space coords (body 0,0..56,68; eyes (22,30)/(34,30); head dome top ~y6;
 * feet ~y52..56). Render order: ground (behind, feet) → body+face (core draws
 * the eyes) → worn (goggles, over the eyes, front) → held (telescope) → FX.
 *  - worn   : goggle lenses centred on the eyes (22,30)/(34,30), r5; bridge at
 *             y30 across x25..31; side straps from the lenses to the head sides
 *             (~x13,y29 and ~x43,y29); a little antenna bobble off the dome top
 *             (~x30,y3 up to a bobble at ~x33,y-3).
 *  - held   : Telescope, eyepiece gripped at his hands (~x40,y40), tube raking
 *             up-right with the cream lens skyward (~x65,y11).
 *  - ground : moon-rock mound under the feet, cx24 cy61 rx38 ry9 (#6B6B78),
 *             with two crater rings + a small star pebble.
 *
 * FX coords are Boo-space (sky is y<0; right of Boo is x>45). Keyframes are
 * theme-prefixed ("cosmic-*"); the bonk body shake reuses the global
 * `boo-rx-bonk` from BooDock. transform/opacity only; no Math/Date.
 */

/** Tiny ambient twinkle-stars hugging Boo + one lens sparkle. Deterministic. */
const COSMIC_GAG_STARS: ReadonlyArray<{ x: number; y: number; r: number; delay: number }> = [
  { x: -4, y: -10, r: 1.4, delay: 0 },
  { x: 58, y: -18, r: 1.1, delay: 0.7 },
  { x: 70, y: 8, r: 1.6, delay: 1.4 },
  { x: 4, y: -26, r: 1.0, delay: 2.1 },
  { x: 50, y: -32, r: 1.3, delay: 0.4 },
];

/** Four-point star path centred at (0,0), radius r. */
function sparkPath(r: number): string {
  const t = r * 0.34;
  return `M0 ${-r} L${t} ${-t} L${r} 0 L${t} ${t} L0 ${r} L${-t} ${t} L${-r} 0 L${-t} ${-t} Z`;
}

/**
 * Space goggles — WORN. Two round glassy lenses sit exactly over the core eyes
 * at (22,30) and (34,30) (r5, dark glassy fill, cyan rim, white glint), joined
 * by a bridge across the nose and a strap line wrapping to each side of the
 * head. A tiny antenna bobble pokes off the dome top. Painted IN FRONT of the
 * face so the eyes read as goggled.
 */
function CosmicGoggles() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.18))" }}>
      {/* strap wrapping to the sides of the head, behind the lenses */}
      <path
        d="M13 29 L18 30 M40 30 L43 29"
        fill="none"
        stroke="#3A3550"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* bridge across the nose between the two lenses */}
      <path d="M27 30 L31 30" fill="none" stroke="#3A3550" strokeWidth="2.4" strokeLinecap="round" />
      {/* left lens over eye (22,30) */}
      <circle cx="22" cy="30" r="5" fill="#181527" stroke="#5EF0E0" strokeWidth="1.6" />
      <circle cx="20.4" cy="28.4" r="1.1" fill="#ffffff" opacity={0.85} />
      {/* right lens over eye (34,30) */}
      <circle cx="34" cy="30" r="5" fill="#181527" stroke="#5EF0E0" strokeWidth="1.6" />
      <circle cx="32.4" cy="28.4" r="1.1" fill="#ffffff" opacity={0.85} />
      {/* tiny antenna bobble off the dome top (~x30,y3 → bobble ~x33,y-3) */}
      <path d="M30 3 Q31.5 -1 33 -3" fill="none" stroke="#3A3550" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="33" cy="-3.4" r="1.8" fill="#5EF0E0" stroke="#3A3550" strokeWidth="1" />
    </g>
  );
}

/**
 * Moon-rock / crater — GROUND. A grey rounded rock mound under his feet
 * (cx24 cy61 rx38 ry9), with two little crater rings and a star pebble.
 * Static, painted behind the body group.
 */
function CosmicGround() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.18))" }}>
      <ellipse cx="24" cy="61" rx="38" ry="9" fill="#6B6B78" stroke="#4C4C58" strokeWidth="1.5" />
      <ellipse cx="24" cy="58.5" rx="34" ry="6" fill="#7A7A88" opacity={0.55} />
      {/* crater rings */}
      <ellipse cx="6" cy="61" rx="5" ry="2.2" fill="none" stroke="#4C4C58" strokeWidth="1.4" />
      <ellipse cx="42" cy="62.5" rx="6.5" ry="2.6" fill="none" stroke="#4C4C58" strokeWidth="1.4" />
      {/* little star pebble resting on the rock */}
      <path d={sparkPath(1.8)} transform="translate(50 59)" fill="#EAE6F4" opacity={0.8} />
    </g>
  );
}

export const cosmic: BooThemeConfig = {
  pose: "lookup",

  // Goggles worn over the eyes (front of the face).
  worn: <CosmicGoggles />,

  // Moon rock under his feet (behind the body).
  ground: <CosmicGround />,

  // Telescope held UP toward the sky: the gripped lower tube sits at his hands
  // (~x40,y40), the tube rakes up-right, and the cream lens points skyward at
  // (~x65,y11). Pulled left/down so the tripod tucks close to the body.
  held: <Telescope transform="translate(26 10) rotate(-14) scale(1.08)" />,

  reactionClass: "boo-rx-bonk",

  // Hover signature — a SLOW ZERO-G SPIN: he drifts upward a touch and rotates
  // gently to-and-fro, the antenna bobble + telescope orbiting with him (a
  // weightless, star-gazing sway). Looping, eased, GPU-only. ~900ms.
  hoverClass: "cosmic-hover",
  hoverStyles: `
@keyframes cosmic-hover {
  0%   { transform: rotate(0deg) translateY(0); }
  30%  { transform: rotate(6deg) translateY(-3px); }
  65%  { transform: rotate(-4deg) translateY(-1.5px); }
  100% { transform: rotate(0deg) translateY(0); }
}
.cosmic-hover { transform-origin: 28px 52px;
  animation: cosmic-hover 0.9s ease-in-out infinite; }
`,

  gagFx: () => (
    <g aria-hidden="true">
      {COSMIC_GAG_STARS.map((s, i) => (
        <path
          key={i}
          d={sparkPath(s.r)}
          transform={`translate(${s.x} ${s.y})`}
          fill="#EAE6F4"
          opacity={0.85}
          style={{
            transformOrigin: "center",
            transformBox: "fill-box",
            animation: `cosmic-twinkle 3.4s ease-in-out ${s.delay}s infinite`,
          }}
        />
      ))}
      {/* faint sparkle riding the telescope lens glass. The held tube's lens is
          at body-local (~x65,y11); since the body group is tilted ~-7° (lookup)
          about (28,60), that lens renders near world (~x59,y7) — this world-space
          sparkle is placed there so it lands ON the glass, not in empty sky. */}
      <path
        d={sparkPath(1.8)}
        transform="translate(59 7)"
        fill="#5EF0E0"
        opacity={0.7}
        style={{
          transformOrigin: "center",
          transformBox: "fill-box",
          animation: "cosmic-lens 2.6s ease-in-out infinite",
        }}
      />
    </g>
  ),

  // Click reaction: a small comet streaks in from up-right and bonks his head
  // (body shake is the global boo-rx-bonk applied by BooScene).
  reactionFx: (
    <g aria-hidden="true">
      <g style={{ animation: "cosmic-comet 0.9s cubic-bezier(0.4,0,0.7,1) both" }}>
        {/* tail */}
        <path
          d="M14 -6 L40 -22"
          fill="none"
          stroke="#5EF0E0"
          strokeWidth="2"
          strokeLinecap="round"
          opacity={0.6}
        />
        {/* head — small four-point comet star landing near the crown (x28,y4) */}
        <path d={sparkPath(2.6)} transform="translate(28 4)" fill="#F4F2EC" />
      </g>
      {/* little impact pop sparkles at the crown */}
      <g style={{ animation: "cosmic-pop 0.9s ease-out 0.3s both" }}>
        <circle cx="22" cy="3" r="1" fill="#9B6AE8" />
        <circle cx="34" cy="3" r="1" fill="#9B6AE8" />
        <circle cx="28" cy="-2" r="1" fill="#EAE6F4" />
      </g>
    </g>
  ),

  styles: `
@keyframes cosmic-twinkle {
  0%, 100% { opacity: 0.18; transform: scale(0.7); }
  50%      { opacity: 0.9;  transform: scale(1); }
}
@keyframes cosmic-lens {
  0%, 100% { opacity: 0.25; transform: scale(0.8) rotate(0deg); }
  50%      { opacity: 0.8;  transform: scale(1.1) rotate(20deg); }
}
@keyframes cosmic-comet {
  0%   { opacity: 0; transform: translate(26px, -34px) scale(0.8); }
  35%  { opacity: 1; transform: translate(0, 0) scale(1); }
  60%  { transform: translate(0, 2px) scale(0.96); }
  100% { opacity: 0; transform: translate(0, 0) scale(1); }
}
@keyframes cosmic-pop {
  0%   { opacity: 0; transform: translateY(2px) scale(0.6); }
  40%  { opacity: 1; transform: translateY(-3px) scale(1); }
  100% { opacity: 0; transform: translateY(-7px) scale(1.1); }
}
`,
};
