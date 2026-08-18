/**
 * Vance — Garden personality.
 *
 * Atmosphere: calm, organic, sage. A living corner: a sprout that slowly
 * grows, a couple of leaves swaying in a soft breeze, and an occasional
 * butterfly silhouette crossing — quiet, patient, growing.
 *
 * EASTER EGG: "sprout trail". As the cursor moves, a tiny sprout dot
 * occasionally blooms at the cursor (throttled to ~1 per 600ms) and fades over
 * ~1.5s — a soft trail that follows your hand. Disabled under reduced motion.
 */
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { usePointerPosition, useTransientList, type Point } from "../useThemeEasterEgg";

const LEAF = "rgba(46,84,40,1)";

const KEYFRAMES = `
@keyframes gardenSproutGrow {
  0%   { transform: scaleY(0.08) scaleX(0.4); opacity: 0; }
  18%  { opacity: 0.7; }
  60%  { transform: scaleY(1.06) scaleX(1.02); opacity: 0.85; }
  80%  { transform: scaleY(0.97) scaleX(1); }
  100% { transform: scaleY(1) scaleX(1); opacity: 0.82; }
}
@keyframes gardenLeafSway {
  0%,100% { transform: rotate(-3deg) skewX(-1deg); }
  50%      { transform: rotate(4deg) skewX(1.5deg); }
}
@keyframes gardenLeafSway2 {
  0%,100% { transform: rotate(2deg) skewX(1deg); }
  50%      { transform: rotate(-5deg) skewX(-2deg); }
}
@keyframes gardenButterfly {
  0%   { transform: translateX(-90px) translateY(0px); opacity: 0; }
  8%   { opacity: 0.45; }
  50%  { transform: translateX(60vw) translateY(-40px); opacity: 0.4; }
  92%  { opacity: 0.3; }
  100% { transform: translateX(110vw) translateY(-10px); opacity: 0; }
}
@keyframes gardenButterflyWing {
  0%,100% { transform: scaleY(1); }
  50%      { transform: scaleY(0.3); }
}
@keyframes gardenSproutEgg {
  0%   { transform: scale(0.2); opacity: 0; }
  25%  { transform: scale(1); opacity: 0.55; }
  100% { transform: scale(1.1) translateY(-6px); opacity: 0; }
}
@keyframes gardenWaterPerk {
  0%, 100% { transform: rotate(-1deg); }
  50%      { transform: rotate(3deg); }
}
`;

const SPROUT_TTL = 1500;
const SPROUT_THROTTLE = 600;

export function GardenPersonality(): ReactElement {
  const reduceMotion = usePrefersReducedMotion();
  const pointer = usePointerPosition(!reduceMotion);
  const { items: sprouts, push } = useTransientList<Point>(SPROUT_TTL);
  const lastSproutAt = useRef(0);
  const pushRef = useRef(push);
  useEffect(() => { pushRef.current = push; }, [push]);

  // Throttle: bloom at most one sprout per SPROUT_THROTTLE ms as cursor moves.
  useEffect(() => {
    if (!pointer || reduceMotion) return;
    const now = Date.now();
    if (now - lastSproutAt.current < SPROUT_THROTTLE) return;
    lastSproutAt.current = now;
    pushRef.current(pointer);
  }, [pointer, reduceMotion]);

  return (
    <div
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />

      {/* Living corner: sprout growing from the ground */}
      {!reduceMotion && (
        <svg
          width="72"
          height="110"
          viewBox="0 0 72 110"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{
            position: "fixed",
            right: 52,
            bottom: 40,
            pointerEvents: "none",
            zIndex: 0,
            opacity: 0.82,
            transformOrigin: "bottom center",
            animation: "gardenSproutGrow 6s cubic-bezier(0.16,1,0.3,1) both",
          }}
        >
          {/* Main stem */}
          <path
            d="M36 108 C36 90 34 72 36 52"
            stroke={LEAF}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Left leaf — sways */}
          <g style={{ transformOrigin: "36px 72px", animation: "gardenLeafSway 5.5s ease-in-out infinite" }}>
            <path
              d="M36 72 C24 66 14 58 18 44 C26 52 32 64 36 72 Z"
              stroke={LEAF}
              strokeWidth="1"
              fill="rgba(46,84,40,0.18)"
              strokeLinecap="round"
            />
          </g>
          {/* Right leaf — sways with offset */}
          <g style={{ transformOrigin: "36px 58px", animation: "gardenLeafSway2 7s ease-in-out infinite" }}>
            <path
              d="M36 58 C48 52 58 46 54 32 C46 40 40 50 36 58 Z"
              stroke={LEAF}
              strokeWidth="1"
              fill="rgba(46,84,40,0.18)"
              strokeLinecap="round"
            />
          </g>
          {/* Top unfurling bud — gently perks as it's being watered */}
          <g style={{ transformOrigin: "36px 52px", animation: "gardenWaterPerk 4s ease-in-out infinite" }}>
            <path
              d="M36 52 C30 44 28 36 36 32 C44 36 42 44 36 52 Z"
              stroke={LEAF}
              strokeWidth="1"
              fill="rgba(46,84,40,0.22)"
              strokeLinecap="round"
            />
          </g>
        </svg>
      )}

      {/* Stroke-only ambient leaves — always visible (static) */}
      <svg
        width="80"
        height="100"
        viewBox="0 0 80 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{
          position: "fixed",
          right: 48,
          bottom: 48,
          width: 80,
          height: 100,
          pointerEvents: "none",
          zIndex: 0,
          opacity: 0.09,
        }}
      >
        <path d="M 60 90 C 40 65 20 50 40 20 C 60 50 70 65 60 90 Z" stroke={LEAF} strokeWidth="1" fill="none" strokeLinecap="round" />
        <path d="M 45 95 C 28 72 15 55 35 28 C 50 55 58 72 45 95 Z" stroke={LEAF} strokeWidth="1" fill="none" strokeLinecap="round" />
        <path d="M 30 88 C 18 68 10 52 28 30 C 40 52 44 68 30 88 Z" stroke={LEAF} strokeWidth="1" fill="none" strokeLinecap="round" />
      </svg>

      {/* Butterfly silhouette — crosses occasionally on a long-delay loop */}
      {!reduceMotion && (
        <svg
          width="24"
          height="18"
          viewBox="0 0 24 18"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          style={{
            position: "fixed",
            top: "28%",
            left: 0,
            pointerEvents: "none",
            zIndex: 0,
            opacity: 0,
            animation: "gardenButterfly 18s ease-in-out 12s infinite",
          }}
        >
          {/* Left wings */}
          <g style={{ transformOrigin: "12px 9px", animation: "gardenButterflyWing 0.32s ease-in-out infinite" }}>
            <path d="M12 9 C6 4 1 2 2 8 C3 12 8 12 12 9 Z" fill={LEAF} opacity="0.55" />
            <path d="M12 9 C6 12 2 15 4 17 C7 18 10 15 12 9 Z" fill={LEAF} opacity="0.4" />
          </g>
          {/* Right wings */}
          <g style={{ transformOrigin: "12px 9px", animation: "gardenButterflyWing 0.32s ease-in-out infinite" }}>
            <path d="M12 9 C18 4 23 2 22 8 C21 12 16 12 12 9 Z" fill={LEAF} opacity="0.55" />
            <path d="M12 9 C18 12 22 15 20 17 C17 18 14 15 12 9 Z" fill={LEAF} opacity="0.4" />
          </g>
          {/* Body */}
          <line x1="12" y1="5" x2="12" y2="14" stroke={LEAF} strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
        </svg>
      )}

      {/* Easter egg: sprout trail blooming at the cursor */}
      {sprouts.map((sp) => (
        <svg
          key={sp.id}
          width={12}
          height={14}
          viewBox="0 0 12 14"
          fill="none"
          style={{
            position: "fixed",
            left: sp.x - 6,
            top: sp.y - 10,
            pointerEvents: "none",
            transformOrigin: "bottom center",
            animation: `gardenSproutEgg ${SPROUT_TTL}ms ease-out forwards`,
          }}
        >
          <path d="M6 14 L6 6" stroke={LEAF} strokeWidth="1" strokeLinecap="round" />
          <path d="M6 8 C 2 7 1 4 3 3 C 5 4 6 6 6 8 Z" fill={LEAF} opacity="0.7" />
          <path d="M6 9 C 10 8 11 5 9 4 C 7 5 6 7 6 9 Z" fill={LEAF} opacity="0.7" />
        </svg>
      ))}
    </div>
  );
}
