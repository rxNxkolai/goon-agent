/**
 * Vance — Library personality (atmosphere only).
 *
 * Atmosphere: deep-focus reading room. A faint aged-paper grain, a soft light
 * beam with dust motes drifting through it, a book-stack silhouette at the
 * left edge, and a page-turn corner.
 *
 * EASTER EGG: "evening lamp". Between 18:00 and 06:00 local time a soft warm
 * lamp-glow vignette fades in from the upper-left, as if a reading lamp clicked
 * on at dusk. Felt, not announced — driven by the real local hour. Dust motes
 * hold still under reduced motion; the lamp glow always shows (static).
 *
 * Boo himself is mounted globally by <BooDock>; this layer is pure ambience.
 */
import { useState } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

const KEYFRAMES = `@keyframes libraryDustDrift {
  0%   { transform: translate(0, 0); opacity: 0; }
  12%  { opacity: 0.22; }
  88%  { opacity: 0.18; }
  100% { transform: translate(70px, -120px); opacity: 0; }
}
@keyframes libraryLampFade {
  from { opacity: 0; }
  to   { opacity: 1; }
}`;

// Deterministic mote positions within the soft beam cone (roughly 38–58% x, 15–70% y).
interface Mote {
  left: string;
  top: string;
  duration: number;
  delay: number;
  size: number;
}
const MOTES: Mote[] = [
  { left: "40%", top: "18%", duration: 28, delay: 0,  size: 2 },
  { left: "46%", top: "30%", duration: 34, delay: 6,  size: 2 },
  { left: "52%", top: "22%", duration: 26, delay: 11, size: 3 },
  { left: "44%", top: "48%", duration: 32, delay: 3,  size: 2 },
  { left: "56%", top: "38%", duration: 30, delay: 17, size: 2 },
];

function isEvening(): boolean {
  const h = new Date().getHours();
  return h >= 18 || h < 6;
}

export function LibraryPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  const [cornerHover, setCornerHover] = useState(false);
  // Captured once at mount — the personality remounts on theme switch anyway.
  const [evening] = useState(isEvening);

  const cornerTransition = reduceMotion ? "none" : "transform 200ms ease";
  const cornerTransform = cornerHover
    ? "rotate(-5deg) translateY(-4px)"
    : "rotate(0deg) translateY(0)";

  return (
    <div
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1, overflow: "hidden" }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* 1) Aged paper grain — full-screen, decorative only */}
      <svg
        style={{
          position: "fixed",
          inset: 0,
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          opacity: 0.035,
        }}
      >
        <defs>
          <filter id="library-grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.65"
              numOctaves={3}
              stitchTiles="stitch"
            />
            <feColorMatrix values="0 0 0 0 0.18  0 0 0 0 0.14  0 0 0 0 0.09  0 0 0 0.6 0" />
          </filter>
        </defs>
        <rect width="100%" height="100%" filter="url(#library-grain)" />
      </svg>

      {/* 2) Evening lamp glow (easter egg) — warm glow over the reading column */}
      {evening && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            pointerEvents: "none",
            background:
              "radial-gradient(45% 35% at 50% 40%, color-mix(in srgb, var(--accent) 8%, transparent) 0%, transparent 100%)",
            opacity: reduceMotion ? 1 : 0,
            animation: reduceMotion
              ? undefined
              : "libraryLampFade 3000ms ease-out forwards",
          }}
        />
      )}

      {/* 3) Soft light beam cone — angled shaft from upper-centre */}
      <div
        style={{
          position: "fixed",
          left: "42%",
          top: "-10%",
          width: 140,
          height: "95%",
          pointerEvents: "none",
          background:
            "linear-gradient(180deg, color-mix(in srgb, var(--accent) 18%, transparent) 0%, transparent 100%)",
          opacity: 0.12,
          transform: "rotate(-6deg)",
          transformOrigin: "top center",
          filter: "blur(18px)",
          borderRadius: "0 0 60% 60%",
        }}
      />

      {/* 4) Dust motes drifting upward through the beam */}
      {!reduceMotion &&
        MOTES.map((m, i) => (
          <div
            key={`library-mote-${i}`}
            style={{
              position: "fixed",
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              borderRadius: "50%",
              background: "color-mix(in srgb, var(--accent) 60%, #f5e8c8)",
              opacity: 0,
              pointerEvents: "none",
              animation: `libraryDustDrift ${m.duration}s linear ${m.delay}s infinite`,
            }}
          />
        ))}

      {/* 5) Book-stack silhouette — left edge of screen */}
      <svg
        aria-hidden="true"
        style={{
          position: "fixed",
          left: 0,
          bottom: 0,
          width: 54,
          height: 180,
          pointerEvents: "none",
          opacity: 0.065,
        }}
        viewBox="0 0 54 180"
        preserveAspectRatio="xMinYMax meet"
      >
        {/* Four stacked books with slightly varying widths & heights */}
        <rect x="4"  y="140" width="46" height="14" rx="2" fill="var(--ink)" />
        <rect x="8"  y="118" width="38" height="20" rx="2" fill="var(--ink)" />
        <rect x="2"  y="100" width="44" height="16" rx="2" fill="var(--ink)" />
        <rect x="6"  y="76"  width="40" height="22" rx="2" fill="var(--ink)" />
        {/* Shelf plank */}
        <rect x="0"  y="154" width="54" height="6"  rx="1" fill="var(--ink)" opacity="0.7" />
      </svg>

      {/* 6) Page-turn corner — bottom-right of main canvas */}
      <div
        onMouseEnter={() => setCornerHover(true)}
        onMouseLeave={() => setCornerHover(false)}
        style={{
          position: "fixed",
          bottom: 0,
          right: 0,
          width: 40,
          height: 40,
          pointerEvents: "auto",
          transform: cornerTransform,
          transformOrigin: "bottom right",
          transition: cornerTransition,
        }}
      >
        <svg width={40} height={40} style={{ display: "block" }}>
          <defs>
            <linearGradient id="page-curl-grad" x1="100%" y1="100%" x2="0%" y2="0%">
              <stop offset="0%" stopColor="transparent" />
              <stop offset="100%" stopColor="rgba(92,74,40,0.08)" />
            </linearGradient>
          </defs>
          <polygon points="40,40 40,0 0,40" fill="url(#page-curl-grad)" />
        </svg>
      </div>
    </div>
  );
}
