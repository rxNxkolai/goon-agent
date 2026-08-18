/**
 * Vance — Flower personality (atmosphere only).
 *
 * Atmosphere: soft, blush-pink, premium. A handful of tumbling-arc petals drift
 * down with rotation variety, and a corner flower blooms open and closed on a
 * long loop. All motion is deterministic and reduced-motion-safe.
 *
 * Boo himself is mounted globally by <BooDock>; this layer is pure ambience.
 */
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

// ---------- Keyframes ----------

const KEYFRAMES = `
@keyframes flowerPetalTumble {
  0%   { transform: translateY(-20px) rotate(0deg)   translateX(0);   opacity: 0; }
  8%   { opacity: 0.7; }
  90%  { opacity: 0.55; }
  100% { transform: translateY(110vh)  rotate(var(--petal-rot)) translateX(var(--petal-drift)); opacity: 0; }
}
@keyframes flowerBloom {
  0%,100% { transform: scale(0.62) rotate(-6deg); opacity: 0.55; }
  40%     { transform: scale(1.00) rotate(0deg);  opacity: 0.90; }
  60%     { transform: scale(1.00) rotate(0deg);  opacity: 0.90; }
}
`;

// ---------- Petal SVG ----------

function PetalSVG(): ReactElement {
  return (
    <svg width="12" height="18" viewBox="0 0 12 18" fill="none">
      <path
        d="M 6 0 C 9 4 11 8 9 13 C 7.5 16 4.5 16 3 13 C 1 8 3 4 6 0 Z"
        fill="rgba(210,100,140,0.22)"
        stroke="rgba(200,80,130,0.30)"
        strokeWidth="0.5"
      />
    </svg>
  );
}

// ---------- Tumbling-arc petal rain ----------
// Deterministic configs — no Math.random() at render time.
// --petal-rot: final rotation; --petal-drift: horizontal arc offset.

interface TumblingPetalConfig {
  left: string;
  duration: number;
  delay: number;
  rot: string;
  drift: string;
}

const TUMBLING_PETALS: TumblingPetalConfig[] = [
  { left: "14%", duration: 11, delay: 0,  rot: "220deg",  drift: "40px"  },
  { left: "28%", duration: 14, delay: 3,  rot: "-160deg", drift: "-30px" },
  { left: "44%", duration: 12, delay: 7,  rot: "300deg",  drift: "55px"  },
  { left: "62%", duration: 16, delay: 1,  rot: "-240deg", drift: "-45px" },
  { left: "79%", duration: 13, delay: 5,  rot: "190deg",  drift: "25px"  },
];

// ---------- Corner flower SVG ----------

function CornerFlower(): ReactElement {
  return (
    <div
      style={{
        position: "fixed",
        bottom: 24,
        right: 28,
        pointerEvents: "none",
        transformOrigin: "50% 100%",
        animation: "flowerBloom 12s ease-in-out infinite",
        willChange: "transform, opacity",
      }}
    >
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        {/* 6 petals arranged around center */}
        {[0, 60, 120, 180, 240, 300].map((deg) => (
          <ellipse
            key={deg}
            cx={32 + Math.round(Math.cos(((deg - 90) * Math.PI) / 180) * 14)}
            cy={32 + Math.round(Math.sin(((deg - 90) * Math.PI) / 180) * 14)}
            rx="7"
            ry="11"
            transform={`rotate(${deg} ${32 + Math.round(Math.cos(((deg - 90) * Math.PI) / 180) * 14)} ${32 + Math.round(Math.sin(((deg - 90) * Math.PI) / 180) * 14)})`}
            fill="rgba(220,110,155,0.28)"
            stroke="rgba(200,80,130,0.22)"
            strokeWidth="0.8"
          />
        ))}
        {/* Center */}
        <circle cx="32" cy="32" r="6" fill="rgba(255,200,180,0.60)" stroke="rgba(200,80,130,0.30)" strokeWidth="0.8" />
      </svg>
    </div>
  );
}

// ---------- Component ----------

export function FlowerPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <div aria-hidden="true" style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1, overflow: "hidden" }}>
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* 1) Tumbling-arc petal rain */}
      {!reduceMotion &&
        TUMBLING_PETALS.map((p, i) => (
          <div
            key={`petal-${i}`}
            style={{
              position: "fixed",
              top: -20,
              left: p.left,
              pointerEvents: "none",
              ["--petal-rot" as string]: p.rot,
              ["--petal-drift" as string]: p.drift,
              animation: `flowerPetalTumble ${p.duration}s ease-in ${p.delay}s infinite`,
              willChange: "transform, opacity",
            }}
          >
            <PetalSVG />
          </div>
        ))}

      {/* 2) Corner flower that slowly blooms open / closed */}
      {!reduceMotion && <CornerFlower />}
    </div>
  );
}
