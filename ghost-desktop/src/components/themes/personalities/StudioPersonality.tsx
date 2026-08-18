/**
 * Vance — Studio personality (atmosphere only).
 *
 * Atmosphere: maker's drafting table. A faint engineering blueprint grid
 * (minor + major + center crosshair) and a small reference dot-grid give the
 * crisp, measured feel of a workshop.
 *
 * SCENE DETAIL: A technical line draws itself then erases on a loop via
 * stroke-dasharray/stroke-dashoffset animation — like a drafting sketch
 * being traced and cleared. Coral accents. Crisp, precise, premium.
 *
 * EASTER EGG: "paint fleck". Each click drops a small accent paint fleck that
 * splatters once at the click point (scale up + fade) — a maker leaving a mark.
 * Disabled under reduced motion.
 *
 * Boo himself is mounted globally by <BooDock>; this layer is pure ambience.
 */
import type { CSSProperties, ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { useMultiClick, useTransientList, type Point } from "../useThemeEasterEgg";

const DOT_COLS = 4;
const DOT_ROWS = 6;
const DOT_SPACING = 14;
const DOT_R = 1.5;
const DOT_W = (DOT_COLS - 1) * DOT_SPACING + DOT_R * 2;
const DOT_H = (DOT_ROWS - 1) * DOT_SPACING + DOT_R * 2;

const FLECK_TTL = 700;

// Total dash length for the sketch path — path is ~220 units long
const SKETCH_DASH = 220;

const KEYFRAMES = `@keyframes studioFleck {
  0%   { transform: scale(0.2); opacity: 0; }
  20%  { transform: scale(1); opacity: 0.25; }
  100% { transform: scale(1.6); opacity: 0; }
}
@keyframes studioDraw {
  0%   { stroke-dashoffset: ${SKETCH_DASH}; opacity: 0.7; }
  35%  { stroke-dashoffset: 0; opacity: 0.85; }
  65%  { stroke-dashoffset: 0; opacity: 0.85; }
  100% { stroke-dashoffset: -${SKETCH_DASH}; opacity: 0; }
}`;

// Deterministic splatter offsets around the click point.
const SPLATTER: Array<[number, number, number]> = [
  [0, 0, 4],
  [7, -4, 1.4],
  [-6, 5, 1.2],
  [4, 8, 1],
  [-8, -6, 1.1],
];

export function StudioPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  const { items: flecks, push } = useTransientList<Point>(FLECK_TTL);

  useMultiClick(!reduceMotion, 1, 1, (p) => push(p));

  const dots: ReactElement[] = [];
  for (let row = 0; row < DOT_ROWS; row++) {
    for (let col = 0; col < DOT_COLS; col++) {
      dots.push(
        <circle
          key={`${row}-${col}`}
          cx={col * DOT_SPACING + DOT_R}
          cy={row * DOT_SPACING + DOT_R}
          r={DOT_R}
          fill="color-mix(in srgb, var(--accent) 40%, transparent)"
        />,
      );
    }
  }

  return (
    <div aria-hidden="true" style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}>
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* 1) Blueprint grid */}
      <svg
        width="100%"
        height="100%"
        style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}
      >
        <defs>
          <pattern id="studioMinor" width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="rgba(194,90,40,0.04)" strokeWidth="0.25" />
          </pattern>
          <pattern id="studioMajor" width="80" height="80" patternUnits="userSpaceOnUse">
            <rect width="80" height="80" fill="url(#studioMinor)" />
            <path d="M 80 0 L 0 0 0 80" fill="none" stroke="rgba(194,90,40,0.08)" strokeWidth="0.5" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#studioMajor)" />
        <line x1="710" y1="450" x2="730" y2="450" stroke="rgba(194,90,40,0.15)" strokeWidth="0.75" />
        <line x1="720" y1="440" x2="720" y2="460" stroke="rgba(194,90,40,0.15)" strokeWidth="0.75" />
      </svg>

      {/* 2) 4×6 dot grid — top-right of viewport */}
      <svg
        width={DOT_W}
        height={DOT_H}
        viewBox={`0 0 ${DOT_W} ${DOT_H}`}
        style={{ position: "fixed", top: 24, right: 24, pointerEvents: "none", zIndex: 1 }}
      >
        {dots}
      </svg>

      {/* 3) Technical sketch line that draws itself then erases on a loop */}
      {!reduceMotion && (
        <svg
          width="260"
          height="140"
          viewBox="0 0 260 140"
          fill="none"
          style={{
            position: "fixed",
            left: "22%",
            top: "18%",
            pointerEvents: "none",
            zIndex: 1,
            opacity: 0.55,
          }}
        >
          {/* An L-shaped mechanical bracket with a dimension tick — drafting style */}
          <path
            d="M 20 110 L 20 30 L 120 30 M 20 30 L 60 70 M 100 20 L 100 40 M 140 30 L 240 30 L 240 110 L 140 110 Z"
            stroke="rgba(194,90,40,0.72)"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            strokeDasharray={SKETCH_DASH}
            strokeDashoffset={SKETCH_DASH}
            style={{
              animation: "studioDraw 6s cubic-bezier(0.45,0,0.55,1) infinite",
            }}
          />
        </svg>
      )}

      {/* Easter egg: paint fleck splatter at each click */}
      {flecks.map((f) => {
        const wrap: CSSProperties = {
          position: "fixed",
          left: f.x - 16,
          top: f.y - 16,
          width: 32,
          height: 32,
          pointerEvents: "none",
          animation: `studioFleck ${FLECK_TTL}ms ease-out forwards`,
        };
        return (
          <svg key={f.id} width={32} height={32} viewBox="-16 -16 32 32" style={wrap}>
            {SPLATTER.map(([dx, dy, r], i) => (
              <circle key={i} cx={dx} cy={dy} r={r} fill="var(--accent)" />
            ))}
          </svg>
        );
      })}
    </div>
  );
}
