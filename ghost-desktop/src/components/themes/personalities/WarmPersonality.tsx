/**
 * Vance — Warm personality.
 *
 * Atmosphere: late-afternoon amber. Two soft diagonal light rays angle across
 * the canvas like sun through a window, with slow dust motes drifting within
 * them — the golden, unhurried hour.
 *
 * EASTER EGG: "golden hour". The rays read the real local hour. Before 15:00
 * the light is cooler and fainter; from 15:00 onward it warms and strengthens
 * slightly, as the afternoon tips toward gold. Felt, not announced. Dust motes
 * hold still under reduced motion (rays remain, static).
 */
import { useState, type CSSProperties } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

const KEYFRAMES = `@keyframes warmRayBreathe {
  0%, 100% { opacity: var(--ray-opacity); }
  50% { opacity: calc(var(--ray-opacity) * 1.35); }
}
@keyframes warmMoteDrift {
  0%   { transform: translate(0, 0); opacity: 0; }
  15%  { opacity: 0.5; }
  85%  { opacity: 0.35; }
  100% { transform: translate(-60px, 150px); opacity: 0; }
}`;

interface Mote {
  left: string;
  top: string;
  duration: number;
  delay: number;
  size: number;
}

// Motes sit roughly within the ray band (upper-left to lower-right diagonal).
const MOTES: Mote[] = [
  { left: "30%", top: "12%", duration: 22, delay: 0, size: 2 },
  { left: "44%", top: "26%", duration: 28, delay: 5, size: 3 },
  { left: "55%", top: "18%", duration: 25, delay: 9, size: 2 },
  { left: "66%", top: "34%", duration: 31, delay: 3, size: 2 },
  { left: "76%", top: "22%", duration: 26, delay: 12, size: 3 },
  { left: "50%", top: "40%", duration: 30, delay: 7, size: 2 },
];

function isGoldenHour(): boolean {
  return new Date().getHours() >= 15;
}

export function WarmPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  // Captured once at mount; personality remounts on theme switch.
  const [golden] = useState(isGoldenHour);

  // Golden hour: warmer + perceptibly stronger light (≈1.7× base).
  const rayOpacity = golden ? 0.18 : 0.10;
  const rayTint = golden
    ? "color-mix(in srgb, var(--accent) 70%, #ffae5a)"
    : "color-mix(in srgb, var(--accent) 45%, #d9c8a0)";

  const rayBase: CSSProperties = {
    position: "fixed",
    pointerEvents: "none",
    top: "-20%",
    height: "150%",
    filter: "blur(20px)",
    transformOrigin: "top center",
    ["--ray-opacity" as string]: rayOpacity,
    opacity: rayOpacity,
    animation: reduceMotion ? undefined : "warmRayBreathe 14s ease-in-out infinite",
    background: `linear-gradient(180deg, color-mix(in srgb, ${rayTint} 100%, transparent), transparent)`,
  };

  return (
    <div
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1, overflow: "hidden" }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* Diagonal light ray 1 */}
      <div
        style={{
          ...rayBase,
          left: "28%",
          width: 120,
          transform: "rotate(18deg)",
        }}
      />
      {/* Diagonal light ray 2 (wider, fainter) */}
      <div
        style={{
          ...rayBase,
          left: "52%",
          width: 200,
          ["--ray-opacity" as string]: rayOpacity * 0.7,
          opacity: rayOpacity * 0.7,
          transform: "rotate(18deg)",
          animationDelay: reduceMotion ? undefined : "4s",
        }}
      />

      {/* Slow dust motes within the rays */}
      {!reduceMotion &&
        MOTES.map((m, i) => (
          <div
            key={`mote-${i}`}
            style={{
              position: "fixed",
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              borderRadius: "50%",
              background: rayTint,
              opacity: 0,
              pointerEvents: "none",
              animation: `warmMoteDrift ${m.duration}s linear ${m.delay}s infinite`,
            }}
          />
        ))}

    </div>
  );
}
