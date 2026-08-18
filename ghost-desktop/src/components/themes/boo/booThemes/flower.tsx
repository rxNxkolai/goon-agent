import type { ReactElement } from "react";
import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Flower — Flower-crown Boo. He WEARS a little crown of tiny blossoms arched
 * across the top of his head, HOLDS a single bloom to his side, and STANDS ON a
 * grassy patch (with one tiny flower poking up). Idle: a heart pops and floats
 * up in the gap between Boo and his held bloom. Click → a petal drops onto his
 * head (base `boo-rx-bonk` shakes the body).
 *
 * "Wear + Play + Ground" layout (Boo-space; body 0,0..56,68; head dome top ~y6,
 * crown ~x18..38; eyes (22,30)/(34,30); feet ~y52..56):
 *
 *  - worn (flower crown): a row of 5 tiny 5-dot blossoms (cream centers) arched
 *    across the top of the head dome from x10..46 along y3..9, with two small
 *    green leaves tucked between them. Painted IN FRONT of the body so it rests
 *    on his head. Petals carry the soft pink/tint; leaves are hardcoded green.
 *  - held (single bloom): a green stem + leaf + a 5-petal flower head held to his
 *    RIGHT side, x ≈ 50..64, y ≈ 36..52. Pink petals, cream center, green stem.
 *  - ground (grass patch): a low green mound (cx24 cy61 rx38 ry8) under the feet
 *    with a few blade tufts and one tiny flower growing. Static, behind the body.
 *  - gagFx (idle): a heart that pops and floats up BETWEEN Boo (right edge ≈ x45)
 *    and his held bloom (≈ x57): rises around x 48→54, y 40→14.
 *  - reactionFx (bonk): a single petal dropping from above onto his head (≈ x28).
 *  Leaves/stems are hardcoded GREEN, petals the pink/tint — so plants read as
 *  plants, not blobs.
 */

const STEM_GREEN = "#4A8A3A";
const LEAF_GREEN = "rgba(96,160,70,0.85)";
const LEAF_EDGE = "#3E7A30";
const GRASS = "#6FB257";
const GRASS_DK = "#4C8A3C";
const BLOOM = "var(--boo-tint, var(--accent))";
const CREAM = "#EFE7D8";

const STYLES = `
@keyframes flower-heart {
  /* Rises in the gap between Boo (x≈45) and his held bloom (x≈57): x 48→54, y 40→14. */
  0%   { opacity: 0; transform: translate(48px, 40px) scale(0.3); }
  18%  { opacity: 0.95; transform: translate(49px, 36px) scale(1); }
  70%  { opacity: 0.75; transform: translate(52px, 22px) scale(1); }
  100% { opacity: 0; transform: translate(54px, 14px) scale(0.7); }
}
.flower-heart { transform-box: fill-box; transform-origin: center;
  animation: flower-heart 3.8s ease-in-out infinite; }
@keyframes flower-petal {
  /* Drops from above onto his head (~x28), settling with a little bonk wobble. */
  0%   { opacity: 0; transform: translate(28px, -26px) rotate(-30deg); }
  25%  { opacity: 0.9; }
  60%  { opacity: 0.9; transform: translate(28px, 2px) rotate(12deg); }
  75%  { transform: translate(28px, -2px) rotate(6deg); }
  100% { opacity: 0; transform: translate(28px, 0px) rotate(10deg); }
}
.flower-petal { transform-box: fill-box; transform-origin: center;
  animation: flower-petal 0.9s cubic-bezier(0.34,1.4,0.6,1) both; }
`;

/**
 * Hover signature — a BLOOM + PETAL FLUTTER: he swells open with a soft scale-up
 * and a delicate side-to-side flutter (crown + held bloom riding along), as if
 * the whole posy opens to greet you. Looping, eased, GPU-only. ~640ms.
 */
const FLOWER_HOVER = `
@keyframes flower-hover {
  0%   { transform: scale(1) rotate(0deg); }
  30%  { transform: scale(1.05) rotate(-2.5deg); }
  55%  { transform: scale(1.04) rotate(2.5deg); }
  78%  { transform: scale(1.02) rotate(-1deg); }
  100% { transform: scale(1) rotate(0deg); }
}
.flower-hover { transform-origin: 28px 50px;
  animation: flower-hover 0.64s ease-in-out infinite; }
`;

/** A tiny 5-dot blossom with a cream center, drawn at the given center. */
function blossom(cx: number, cy: number, r: number, key: string) {
  return (
    <g key={key}>
      {[0, 72, 144, 216, 288].map((deg) => (
        <ellipse
          key={deg}
          cx={cx}
          cy={cy}
          rx={r * 0.5}
          ry={r}
          transform={`rotate(${deg} ${cx} ${cy}) translate(0 ${-r})`}
          fill={BLOOM}
          opacity="0.85"
        />
      ))}
      <circle cx={cx} cy={cy} r={r * 0.55} fill={CREAM} stroke={BLOOM} strokeWidth="0.7" />
    </g>
  );
}

/**
 * Flower crown — WORN, arched across the top of the head dome (x10..46, y3..9).
 * Five tiny blossoms following the dome curve, with two green leaves tucked
 * between them. Painted in front of the body so it rests on his head.
 */
const flowerCrown: ReactElement = (
  <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.12))" }}>
    {/* two small green leaves tucked into the crown */}
    <path d="M18 7 C14 6 12 8 14 11 C17 11 19 9 18 7 Z" fill={LEAF_GREEN}
          stroke={LEAF_EDGE} strokeWidth="0.7" strokeLinejoin="round" />
    <path d="M38 7 C42 6 44 8 42 11 C39 11 37 9 38 7 Z" fill={LEAF_GREEN}
          stroke={LEAF_EDGE} strokeWidth="0.7" strokeLinejoin="round" />
    {/* five blossoms arched along the dome top (ends dip, center rides high) */}
    {blossom(11, 9, 3, "fc-0")}
    {blossom(19.5, 5.5, 3.2, "fc-1")}
    {blossom(28, 4, 3.4, "fc-2")}
    {blossom(36.5, 5.5, 3.2, "fc-3")}
    {blossom(45, 9, 3, "fc-4")}
  </g>
);

/**
 * Single bloom held to his RIGHT side (x ≈ 50..64, y ≈ 36..52): a green stem +
 * leaf and a 5-petal flower head (pink petals, cream center). HELD — front.
 */
const flowerHeld: ReactElement = (
  <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.12))" }}>
    {/* green stem rising from near his hand up to the flower head */}
    <path d="M57 52 Q56 46 57 39" fill="none" stroke={STEM_GREEN}
          strokeWidth="2" strokeLinecap="round" />
    {/* green leaf on the stem */}
    <path d="M57 46 C62 44 65 46 63 50 C60 51 57 49 57 46 Z" fill={LEAF_GREEN}
          stroke={LEAF_EDGE} strokeWidth="0.8" strokeLinejoin="round" />
    {/* 5-petal flower head — even 72°, equal radius about center (57,37) */}
    {[0, 72, 144, 216, 288].map((deg) => (
      <ellipse key={deg} cx="57" cy="37" rx="2.6" ry="4.4"
               transform={`rotate(${deg} 57 37) translate(0 -4.4)`}
               fill={BLOOM} opacity="0.85" />
    ))}
    <circle cx="57" cy="37" r="2.4" fill={CREAM} stroke={BLOOM} strokeWidth="1" />
  </g>
);

/**
 * Grassy patch under the feet — the GROUND. Low green mound (cx24 cy61 rx38 ry8)
 * with a few blade tufts and one tiny flower growing. Static, behind the body.
 */
function FlowerGround() {
  // Deterministic grass blades along the mound top (no Math.random).
  const blades: { x: number; h: number; lean: number }[] = [
    { x: -8, h: 6, lean: -1 }, { x: 0, h: 8, lean: 1 }, { x: 8, h: 6, lean: -1 },
    { x: 16, h: 9, lean: 2 }, { x: 32, h: 7, lean: -1 }, { x: 40, h: 8, lean: 1 },
    { x: 48, h: 6, lean: -2 }, { x: 56, h: 7, lean: 1 },
  ];
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.10))" }}>
      {/* low green grass mound under the feet */}
      <ellipse cx="24" cy="61" rx="38" ry="8" fill={GRASS} stroke={GRASS_DK}
               strokeWidth="1.2" />
      {/* darker seam for grounding */}
      <path d="M-12 59.5 Q24 64 60 59.5" fill="none" stroke={GRASS_DK}
            strokeWidth="1" strokeLinecap="round" opacity="0.55" />
      {/* blade tufts fringing the mound top */}
      {blades.map((b) => (
        <path
          key={b.x}
          d={`M${b.x} 57 Q${b.x + b.lean} ${57 - b.h * 0.6} ${b.x + b.lean * 2} ${57 - b.h}`}
          fill="none"
          stroke={b.x % 4 === 0 ? GRASS_DK : GRASS}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ))}
      {/* one tiny flower growing from the patch (x ≈ 24) */}
      <path d="M24 57 Q23.4 53 24 49.5" fill="none" stroke={STEM_GREEN}
            strokeWidth="1.6" strokeLinecap="round" />
      {blossom(24, 48, 2.4, "fg-bloom")}
    </g>
  );
}

/**
 * Heart popping up in the gap BETWEEN Boo and his held bloom, floating up on a
 * loop. The keyframe carries it from (x 48, y 40) up to (x 54, y 14) — staying
 * inside the slot between Boo's right edge (≈ x45) and his bloom (≈ x57), so the
 * "he loves the flower" beat reads.
 */
function flowerGag(phase: BooPhase): ReactElement | null {
  if (phase !== "idle") return null;
  return (
    <g aria-hidden="true" className="flower-heart" transform="translate(48 40)">
      <path d="M0 8 C-5 4 -6.5 1 -5.4 -1.3 C-4.5 -3.2 -2 -3.3 0 -1.1 C2 -3.3 4.5 -3.2 5.4 -1.3 C6.5 1 5 4 0 8 Z"
            fill="rgba(225,110,150,0.7)" stroke="rgba(200,80,130,0.55)" strokeWidth="0.6" />
    </g>
  );
}

/** A single petal dropping from above onto Boo's head (the bonk). Reaction FX. */
const flowerReaction: ReactElement = (
  <g aria-hidden="true" className="flower-petal" transform="translate(28 0)">
    <path d="M0 -10 C3 -6 5 -2 3 3 C1.5 6 -1.5 6 -3 3 C-5 -2 -3 -6 0 -10 Z"
          fill="rgba(210,100,140,0.6)" stroke="rgba(200,80,130,0.45)" strokeWidth="0.6" />
  </g>
);

/** Flower — flower-crown Boo: crown (worn), single bloom (held), grass patch (ground). */
export const flower: BooThemeConfig = {
  pose: "float",
  worn: flowerCrown,
  held: flowerHeld,
  ground: <FlowerGround />,
  gagFx: flowerGag,
  reactionFx: flowerReaction,
  reactionClass: "boo-rx-bonk",
  hoverClass: "flower-hover",
  hoverStyles: FLOWER_HOVER,
  styles: STYLES,
};
