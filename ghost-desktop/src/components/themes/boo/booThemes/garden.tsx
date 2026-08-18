import type { ReactElement } from "react";
import { WateringCan } from "../booProps";
import type { BooPhase } from "../BooScene";
import type { BooThemeConfig } from "./types";

/**
 * Garden — Gardener Boo. He WEARS a straw sun hat on his head, HOLDS a watering
 * can tilted to his left, and STANDS ON a grass-and-soil patch with a little
 * sprout growing right under the can's spout. Idle: cool droplets fall from the
 * spout onto the sprout (which perks up as it drinks). Click → sneeze (base
 * `boo-rx-sneeze` shakes the body) puffing pollen petals from near his face.
 *
 * "Wear + Play + Ground" layout (Boo-space; body 0,0..56,68; head dome top ~y6,
 * crown bump ~x18..38; eyes (22,30)/(34,30); mouth y38; feet ~y52..56):
 *
 *  - worn (straw sun hat): a wide brim ellipse spanning x4..52 at y10..16, plus
 *    a rounded crown bump (~x18..38, y2..11) sitting on top of the head dome,
 *    with a thin band where crown meets brim. Painted IN FRONT of the body so it
 *    reads as resting on his head. Straw colors hardcoded so it never tints.
 *  - held (WateringCan): placed to his LEFT and tilted so the rose-head spout
 *    points DOWN toward the ground. The prop's spout tip is local (3,28); with
 *    translate(-22 28) scale(0.92) + a small CW tilt, the spout tip lands at
 *    Boo-space ≈ (-19, 54) — directly above the ground sprout.
 *  - ground (grass + soil patch): a brown soil strip (cx24 cy62 rx40 ry8) under
 *    his feet, topped with green grass blades, and a small SPROUT positioned at
 *    x ≈ -19 (directly under the spout tip) so the falling water lands on it.
 *    Static, behind the body, under the feet.
 *  - gagFx (idle): four droplets falling STRAIGHT DOWN from the spout tip
 *    (x ≈ -19, y 54) onto the sprout canopy (≈ y 58..60); the sprout perks.
 *  - reactionFx (sneeze): three pollen petals puffing outward from near his
 *    nose/mouth (x ≈ 18..34, y 34..40).
 *  Hat = straw (hardcoded #E3C77E/#CBA85A); grass = green; soil = brown; water =
 *  cool blue — so each part reads as itself, never as a tint blob.
 */

const STRAW = "#E3C77E";
const STRAW_DK = "#CBA85A";
const STRAW_BAND = "#8C6B3A";
const SOIL = "#7A5234";
const SOIL_DK = "#5E3E27";
const GRASS = "#5BA046";
const GRASS_DK = "#3E7A30";
const STEM = "#4A8A3A";
const LEAF_FILL = "rgba(96,160,70,0.85)";
const WATER = "#7FB0C8";

const GARDEN_STYLES = `
@keyframes garden-perk {
  0%, 100% { transform: rotate(-2deg) scaleY(0.98); }
  50%      { transform: rotate(3deg) scaleY(1.04); }
}
@keyframes garden-drop {
  /* Falls straight down from the spout tip (y≈54) onto the sprout canopy
     (≈ y58..60): travels +5..6px, then flattens (splash) on the leaves. */
  0%   { opacity: 0; transform: translateY(0) scaleY(0.7); }
  14%  { opacity: 0.95; }
  78%  { opacity: 0.95; transform: translateY(5px) scaleY(1.15); }
  100% { opacity: 0; transform: translateY(6px) scaleX(1.6) scaleY(0.35); }
}
@keyframes garden-pollen-0 {
  0%   { opacity: 0.9; transform: translate(0,0) rotate(0deg); }
  100% { opacity: 0; transform: translate(-13px,-16px) rotate(-120deg); }
}
@keyframes garden-pollen-1 {
  0%   { opacity: 0.85; transform: translate(0,0) rotate(0deg); }
  100% { opacity: 0; transform: translate(10px,-18px) rotate(110deg); }
}
@keyframes garden-pollen-2 {
  0%   { opacity: 0.8; transform: translate(0,0) rotate(0deg); }
  100% { opacity: 0; transform: translate(16px,-9px) rotate(180deg); }
}
.garden-sprout   { animation: garden-perk 4s ease-in-out infinite; transform-origin: -19px 60px; }
.garden-drop-0   { animation: garden-drop 2.2s ease-in 0s   infinite; }
.garden-drop-1   { animation: garden-drop 2.6s ease-in 0.7s infinite; }
.garden-drop-2   { animation: garden-drop 2.4s ease-in 1.3s infinite; }
.garden-drop-3   { animation: garden-drop 2.8s ease-in 1.9s infinite; }
.garden-pollen-0 { animation: garden-pollen-0 0.9s ease-out both; transform-origin: 26px 38px; }
.garden-pollen-1 { animation: garden-pollen-1 0.85s ease-out 0.04s both; transform-origin: 26px 38px; }
.garden-pollen-2 { animation: garden-pollen-2 1s ease-out 0.07s both; transform-origin: 26px 38px; }
`;

/**
 * Hover signature — a happy GARDENER WIGGLE: a brisk side-to-side waggle with a
 * tiny bounce that visibly shakes the watering can (held) so a pollen-y puff
 * feels imminent. Looping, eased, GPU-only. ~440ms — short and chipper.
 */
const GARDEN_HOVER = `
@keyframes garden-hover {
  0%   { transform: rotate(0deg) translateY(0); }
  20%  { transform: rotate(-4deg) translateY(-1.5px); }
  45%  { transform: rotate(4deg) translateY(-2.5px); }
  70%  { transform: rotate(-2deg) translateY(-1px); }
  100% { transform: rotate(0deg) translateY(0); }
}
.garden-hover { transform-origin: 28px 54px;
  animation: garden-hover 0.44s ease-in-out infinite; }
`;

/**
 * Straw sun hat — WORN on the head dome. Brim ellipse (x4..52, y10..16) + a
 * rounded crown bump on top (x18..38, y2..11) with a thin straw band. Painted in
 * front of the body so it sits ON his head.
 */
const gardenHat: ReactElement = (
  <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.14))" }}>
    {/* wide brim — sits across the top of the head dome */}
    <ellipse cx="28" cy="13" rx="24" ry="3.4" fill={STRAW} stroke={STRAW_DK}
             strokeWidth="1.4" strokeLinejoin="round" />
    {/* brim underside hint */}
    <path d="M5 13.6 Q28 17.4 51 13.6" fill="none" stroke={STRAW_DK}
          strokeWidth="1" strokeLinecap="round" opacity="0.7" />
    {/* rounded crown bump on top of the dome */}
    <path d="M18 11 C18 4 22 2 28 2 C34 2 38 4 38 11 Z" fill={STRAW}
          stroke={STRAW_DK} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    {/* thin band where crown meets brim */}
    <path d="M18.5 10.6 Q28 12.6 37.5 10.6" fill="none" stroke={STRAW_BAND}
          strokeWidth="2.2" strokeLinecap="round" />
    {/* a couple straw-weave strokes on the crown */}
    <path d="M21 9 Q28 10.4 35 9 M22 6.4 Q28 7.4 34 6.4" fill="none"
          stroke={STRAW_DK} strokeWidth="0.7" strokeLinecap="round" opacity="0.6" />
  </g>
);

/**
 * Grass + soil patch under the feet — the GROUND. Brown soil strip
 * (cx24 cy62 rx40 ry8), green grass blades along the top, and a small sprout at
 * x ≈ -19 directly under the watering-can spout (so the water lands on it).
 * Static, behind the body.
 */
function GardenGround() {
  // Deterministic grass blades along the soil top (no Math.random).
  const blades: { x: number; h: number; lean: number }[] = [
    { x: -10, h: 7, lean: -2 }, { x: -2, h: 9, lean: 1 }, { x: 6, h: 6, lean: -1 },
    { x: 14, h: 10, lean: 2 }, { x: 22, h: 7, lean: -1 }, { x: 30, h: 9, lean: 1 },
    { x: 38, h: 6, lean: -2 }, { x: 46, h: 8, lean: 1 }, { x: 54, h: 7, lean: -1 },
  ];
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.10))" }}>
      {/* brown soil mound under the feet */}
      <ellipse cx="24" cy="62" rx="40" ry="8" fill={SOIL} stroke={SOIL_DK}
               strokeWidth="1.2" />
      {/* darker soil seam line for grounding */}
      <path d="M-13 60.5 Q24 65 61 60.5" fill="none" stroke={SOIL_DK}
            strokeWidth="1" strokeLinecap="round" opacity="0.6" />
      {/* grass blades fringing the soil top */}
      {blades.map((b) => (
        <path
          key={b.x}
          d={`M${b.x} 58 Q${b.x + b.lean} ${58 - b.h * 0.6} ${b.x + b.lean * 2} ${58 - b.h}`}
          fill="none"
          stroke={b.x % 4 === 0 ? GRASS_DK : GRASS}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ))}
      {/* sprout directly under the spout tip (x ≈ -19), reaching up into the water */}
      <g className="garden-sprout">
        {/* stem */}
        <path d="M-19 60 C-19 56 -18.5 53 -18 50" fill="none" stroke={STEM}
              strokeWidth="2" strokeLinecap="round" />
        {/* left leaf */}
        <path d="M-18.5 56 C-25 55 -28 51 -25.5 47.5 C-21 49.5 -18.5 53 -18.5 56 Z"
              fill={LEAF_FILL} stroke={GRASS_DK} strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
        {/* right/upper leaf reaching up under the spout */}
        <path d="M-18 53 C-11 51.5 -8.5 47 -11 43.5 C-15.5 46 -18 50 -18 53 Z"
              fill={LEAF_FILL} stroke={GRASS_DK} strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}

/**
 * Four water droplets falling STRAIGHT DOWN from the spout tip (x ≈ -19, y 54)
 * onto the sprout canopy below (≈ y 58..60). Tight horizontal cluster so the
 * stream visibly connects spout → sprout; no x-drift. Gag FX.
 */
function GardenDrops() {
  const drops: { x: number; cls: string }[] = [
    { x: -19, cls: "garden-drop-0" },
    { x: -20, cls: "garden-drop-1" },
    { x: -18, cls: "garden-drop-2" },
    { x: -19, cls: "garden-drop-3" },
  ];
  return (
    <g aria-hidden="true">
      {drops.map((d) => (
        <ellipse
          key={d.cls}
          className={d.cls}
          cx={d.x}
          cy={54}
          rx={1.4}
          ry={2.4}
          fill={WATER}
          style={{ transformOrigin: `${d.x}px 54px` }}
        />
      ))}
    </g>
  );
}

/** Three pollen petals puffing outward from near Boo's face on the sneeze. */
function GardenPollen() {
  return (
    <g aria-hidden="true">
      {/* origin near his nose/mouth (x ≈ 26, y 38) so the puff reads from his face */}
      <path className="garden-pollen-0" d="M26 38 q-2 -2 0 -4 q2 2 0 4 Z" fill="rgba(120,170,90,0.85)" />
      <path className="garden-pollen-1" d="M28 37 q2 -2 0 -4 q-2 2 0 4 Z" fill="rgba(140,185,100,0.8)" />
      <path className="garden-pollen-2" d="M24 39 q-2 0 -3 -2 q2 -1 3 2 Z" fill="rgba(120,170,90,0.75)" />
    </g>
  );
}

/** Garden — gardener Boo: straw hat (worn), watering can (held), grass+sprout (ground). */
export const garden: BooThemeConfig = {
  pose: "float",
  worn: gardenHat,
  // Watering can held to his LEFT, tilted CW so the rose-head spout points DOWN
  // at the sprout. Spout tip (local 3,28) → Boo-space ≈ (-19, 54).
  held: (
    <g transform="rotate(14 -10 40)">
      <WateringCan transform="translate(-22 28) scale(0.92)" />
    </g>
  ),
  ground: <GardenGround />,
  gagFx: (phase: BooPhase) => (phase === "idle" ? <GardenDrops /> : null),
  reactionFx: <GardenPollen />,
  reactionClass: "boo-rx-sneeze",
  hoverClass: "garden-hover",
  hoverStyles: GARDEN_HOVER,
  styles: GARDEN_STYLES,
};
