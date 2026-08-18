import type { BooThemeConfig } from "./types";

/**
 * Night — Sleepy stargazer Boo. He WEARS a floppy nightcap drooping over his
 * head dome (pom-pom at the tip, folded brim across the forehead), HOLDS a small
 * 4-point star just above his reaching hand (as if about to catch it), and
 * STANDS ON a low dark hill ridge with a couple of silhouette tufts. While idle
 * the held star twinkles/pulses with a faint glimmer trail. Click → the star
 * drops into his hands with a soft glow ring.
 *
 * The full-screen constellations + make-a-wish star live in NightPersonality;
 * Boo just looks up at them. We do NOT draw the sky here.
 *
 * Boo-space coords (body 0,0..56,68; eyes (22,30)/(34,30); head dome top ~y6;
 * feet ~y52..56). Render order: ground (behind, feet) → body+face (core draws
 * the eyes) → worn (nightcap, on the head, front) → held (reaching star) → FX.
 *  - worn   : nightcap — a <path> brim/body from ~x10,y8 sweeping up to a tip at
 *             ~x48,y-14, soft indigo fill; a folded band brim across the
 *             forehead (~y8..12); a fluffy pom-pom circle at the tip (~x48,y-14).
 *  - held   : a little 4-point star with a soft glow, held just above his
 *             reaching hand at ~x44,y-2.
 *  - ground : dark hill ridge under the feet, cx24 cy61 rx40 ry9 (#1E2440),
 *             with a couple of grass/silhouette tufts.
 *
 * FX coords are Boo-space (sky is y<0). Keyframes are theme-prefixed
 * ("night-*"); the catch hop reuses the global `boo-rx-catch` from BooDock.
 * transform/opacity only; no Math/Date.
 */

/** Four-point star path centred at (0,0), radius r. */
function starPath(r: number): string {
  const t = r * 0.34;
  return `M0 ${-r} L${t} ${-t} L${r} 0 L${t} ${t} L0 ${r} L${-t} ${t} L${-r} 0 L${-t} ${-t} Z`;
}

/**
 * Nightcap — WORN. A floppy pointed cap sitting on the head dome (top ~y6) and
 * drooping to one side, its tip flopping up-right to ~(48,-14). Soft indigo
 * fill, a folded band brim across the forehead (~y8..12), and a fluffy pom-pom
 * at the tip. Painted IN FRONT so it reads as worn on the dome.
 */
function NightCap() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.22))" }}>
      {/* cap body: hugs the dome from the left brim (~x10,y8) up over the crown
          and floppily droops up-right to the tip (~x48,y-14). */}
      <path
        d="M10 9 C9 1 17 -3 26 -3 C36 -3 44 0 48 -14 C44 -6 40 -2 33 0 C25 2 16 4 10 9 Z"
        fill="#3A4170"
        stroke="#2A3058"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* folded band brim across the forehead (~y8..12) */}
      <path
        d="M9 11 C16 6 38 6 45 9 C40 13 14 14 9 11 Z"
        fill="#4A5288"
        stroke="#2A3058"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* fluffy pom-pom at the tip (~x48,y-14) */}
      <circle cx="48" cy="-14" r="3.4" fill="#DCE4FF" stroke="#2A3058" strokeWidth="1" />
      <circle cx="46.6" cy="-15.2" r="0.9" fill="#ffffff" opacity={0.7} />
    </g>
  );
}

/**
 * Reaching star — HELD. A little 4-point star with a soft glow halo held just
 * above his reaching hand (~x44,y-2), as if he's about to catch it. Child of
 * the body group → tracks his bob. Painted in front of the body.
 */
function NightHeldStar() {
  return (
    <g aria-hidden="true">
      <g style={{ animation: "night-held 4.6s ease-in-out infinite" }}>
        {/* soft glow halo behind the star, sitting ON it at (44,-2). */}
        <circle
          cx="44"
          cy="-2"
          r="6"
          fill="#DCE4FF"
          opacity={0.18}
          style={{
            transformOrigin: "44px -2px",
            animation: "night-star-glow 3.2s ease-in-out infinite",
          }}
        />
        {/* the star he's reaching for, just above his hand (x44, y-2). */}
        <path
          d={starPath(3.4)}
          transform="translate(44 -2)"
          fill="#EAF0FF"
          opacity={0.95}
          style={{
            transformOrigin: "center",
            transformBox: "fill-box",
            animation: "night-star-pulse 3.2s ease-in-out infinite",
          }}
        />
        {/* faint glimmer trail just below-left of the star */}
        <circle
          cx="38"
          cy="5"
          r="1"
          fill="#DCE4FF"
          opacity={0.6}
          style={{ animation: "night-glimmer 3.2s ease-in-out 0.8s infinite" }}
        />
      </g>
    </g>
  );
}

/**
 * Dark hill ridge — GROUND. A low dark mound under his feet (cx24 cy61 rx40 ry9,
 * deep indigo), with a couple of grass/silhouette tufts. Static, behind body.
 */
function NightGround() {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.25))" }}>
      <ellipse cx="24" cy="61" rx="40" ry="9" fill="#1E2440" stroke="#141930" strokeWidth="1.5" />
      <ellipse cx="24" cy="58.5" rx="36" ry="6" fill="#28305A" opacity={0.5} />
      {/* grass / silhouette tufts on the ridge */}
      <path d="M2 58 L4 52 L6 58 M6 58 L8.5 53 L10 58" fill="none" stroke="#141930" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M40 59 L42 53 L44 59 M44 59 L46.5 54 L48 59" fill="none" stroke="#141930" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

export const night: BooThemeConfig = {
  pose: "lookup",

  // Nightcap worn on the head dome (front).
  worn: <NightCap />,

  // Star held just above his reaching hand (front of the body).
  held: <NightHeldStar />,

  // Dark hill ridge under his feet (behind the body).
  ground: <NightGround />,

  reactionClass: "boo-rx-catch",

  // Hover signature — a sleepy nightcap TILT: he lolls his head to one side and
  // rocks slowly, the floppy cap swaying with him (drowsy, content). Looping,
  // eased, GPU-only. ~700ms.
  hoverClass: "night-hover",
  hoverStyles: `
@keyframes night-hover {
  0%   { transform: rotate(0deg) translateY(0); }
  35%  { transform: rotate(-5deg) translateY(-2px); }
  70%  { transform: rotate(-2.5deg) translateY(-1px); }
  100% { transform: rotate(0deg) translateY(0); }
}
.night-hover { transform-origin: 28px 40px;
  animation: night-hover 0.7s ease-in-out infinite; }
`,

  // Idle: the held star twinkles/pulses with a faint glimmer trail.
  gagFx: () => <NightHeldStar />,

  // Click reaction: the star drops into his cupped hands (in front of the lower
  // body, ~x28 y44) and settles with a soft glow ring. Body does the global hop.
  reactionFx: (
    <g aria-hidden="true">
      <g style={{ animation: "night-catch-drop 0.95s cubic-bezier(0.4,0,0.6,1) both" }}>
        <path d={starPath(3.2)} transform="translate(28 44)" fill="#F4F2EC" />
        {/* soft catch glow ring */}
        <circle
          cx="28"
          cy="44"
          r="6"
          fill="none"
          stroke="#DCE4FF"
          strokeWidth="1"
          opacity={0.5}
          style={{ animation: "night-catch-glow 0.95s ease-out 0.35s both" }}
        />
      </g>
    </g>
  ),

  styles: `
@keyframes night-held {
  0%, 100% { transform: translateY(0); }
  50%      { transform: translateY(-3px); }
}
@keyframes night-star-pulse {
  0%, 100% { opacity: 0.45; transform: scale(0.82); }
  50%      { opacity: 1;    transform: scale(1.08); }
}
@keyframes night-star-glow {
  0%, 100% { opacity: 0.10; transform: scale(0.8); }
  50%      { opacity: 0.30; transform: scale(1.15); }
}
@keyframes night-glimmer {
  0%, 100% { opacity: 0.15; }
  50%      { opacity: 0.7; }
}
@keyframes night-catch-drop {
  0%   { opacity: 0; transform: translate(20px, -56px) scale(0.7); }
  45%  { opacity: 1; transform: translate(0, 0) scale(1); }
  62%  { transform: translate(0, -3px) scale(1.05); }
  100% { opacity: 1; transform: translate(0, 0) scale(1); }
}
@keyframes night-catch-glow {
  0%   { opacity: 0; transform: scale(0.5); }
  40%  { opacity: 0.6; transform: scale(1); }
  100% { opacity: 0; transform: scale(1.6); }
}
`,
};
