import type { ReactElement } from "react";
import { Book } from "../booProps";
import type { BooThemeConfig } from "./types";
import type { BooPhase } from "../BooScene";

/**
 * Library — Reading Boo. "Wear + Play + Ground" model.
 *   - worn  : round reading glasses — two thin rings over his eyes (rims dark,
 *             lenses unfilled so the eyes show through) + a bridge + side arms.
 *   - held  : an open Book held in front of his lower body.
 *   - ground: a small warm rug under his feet, with a thin border, end fringe,
 *             and a dash of pattern.
 *   - gagFx : sleepy "z"s rising/fading from above his head (he dozes over the
 *             book), staggered.
 *   - reactionFx: click → a startled "!" + a tiny "shh" finger-to-lips mark above
 *             him (body jump is the global `boo-rx-shush`).
 *
 * Boo-space coords (body x≈11..45, y≈6..56; eyes (22,30)/(34,30); mouth y38;
 * crown ~y6; feet ~y52..56):
 *   - glasses : two rings r≈5 centered on the eyes (22,30)/(34,30); bridge
 *               x25..31 @y29; arms from the outer rims to ~x14 / ~x42.
 *   - book    : held lower-front, translate(11 41) scale(0.86).
 *   - rug     : rounded rect x-6..58 / y58..70 (rx5), border inset, fringe lines
 *               at both ends, a couple pattern dashes down the middle.
 */

const RUG = "#C98A4B";
const RUG_DARK = "#A66E37";
const RUG_LINE = "#7E4F23";
const RIM = "#2A2230";

/** Round reading glasses — worn ON the body, over the eyes (rings unfilled). */
function LibraryWorn(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.14))" }}>
      {/* left lens ring over eye (22,30) — no fill so the eye shows through */}
      <circle cx="22" cy="30" r="5" fill="none" stroke={RIM} strokeWidth="1.8" />
      {/* right lens ring over eye (34,30) */}
      <circle cx="34" cy="30" r="5" fill="none" stroke={RIM} strokeWidth="1.8" />
      {/* bridge between the two rings */}
      <path d="M27 29 Q28 27.5 29 29" fill="none" stroke={RIM} strokeWidth="1.8" strokeLinecap="round" />
      {/* arms sweeping back to the sides */}
      <path d="M17 29 L13 27.5 M39 29 L43 27.5" fill="none" stroke={RIM} strokeWidth="1.8" strokeLinecap="round" />
      {/* faint glass glints */}
      <path d="M19 28 L21 26 M31 28 L33 26" fill="none" stroke="#ffffff" strokeWidth="0.9" strokeLinecap="round" opacity="0.5" />
    </g>
  );
}

/** Small warm rug under his feet (x-6..58 / y58..70). Static behind the body. */
function LibraryRug(): ReactElement {
  return (
    <g aria-hidden="true" style={{ filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.12))" }}>
      <rect x="-6" y="58" width="64" height="12" rx="5" fill={RUG} />
      {/* inset border */}
      <rect x="-2" y="60.5" width="56" height="7" rx="3" fill="none" stroke={RUG_DARK} strokeWidth="1" opacity="0.9" />
      {/* fringe lines at both ends */}
      <path d="M-6 60 L-9 60 M-6 64 L-9 64 M-6 68 L-9 68" fill="none" stroke={RUG_LINE} strokeWidth="1" strokeLinecap="round" opacity="0.85" />
      <path d="M58 60 L61 60 M58 64 L61 64 M58 68 L61 68" fill="none" stroke={RUG_LINE} strokeWidth="1" strokeLinecap="round" opacity="0.85" />
      {/* pattern dashes down the middle */}
      <path d="M14 64 L20 64 M26 64 L32 64 M38 64 L44 64" fill="none" stroke={RUG_LINE} strokeWidth="1.1" strokeLinecap="round" opacity="0.55" />
    </g>
  );
}

/** Sleepy "z"s rising from above his head crown (~x28,y6). World-space. */
function libraryGag(phase: BooPhase): ReactElement | null {
  if (phase !== "idle") return null;
  return (
    <g aria-hidden="true">
      <text x="30" y="0" className="library-zzz library-zzz-1"
            fontSize="9" fontStyle="italic" fontWeight="700"
            fill="rgba(26,22,34,0.55)" textAnchor="middle">z</text>
      <text x="35" y="-9" className="library-zzz library-zzz-2"
            fontSize="11" fontStyle="italic" fontWeight="700"
            fill="rgba(26,22,34,0.5)" textAnchor="middle">z</text>
      <text x="40" y="-18" className="library-zzz library-zzz-3"
            fontSize="13" fontStyle="italic" fontWeight="700"
            fill="rgba(26,22,34,0.45)" textAnchor="middle">z</text>
    </g>
  );
}

/** Startled wake-up: a "!" pops above Boo + a tiny "shh" quiet mark. */
const libraryReaction: ReactElement = (
  <g aria-hidden="true" className="library-startle-fx">
    <text x="28" y="-10" fontSize="20" fontWeight="800"
          fill="var(--boo-tint, var(--accent))" textAnchor="middle">!</text>
    <text x="46" y="0" fontSize="8" fontStyle="italic" fontWeight="700"
          fill="rgba(26,22,34,0.5)" textAnchor="middle">shh</text>
  </g>
);

const STYLES = `
@keyframes library-zzz {
  0%   { opacity: 0; transform: translateY(4px) scale(0.7); }
  20%  { opacity: 0.9; transform: translateY(0) scale(1); }
  70%  { opacity: 0.7; transform: translateY(-8px) scale(1.05); }
  100% { opacity: 0; transform: translateY(-16px) scale(0.85); }
}
.library-zzz   { transform-box: fill-box; transform-origin: center; }
.library-zzz-1 { animation: library-zzz 3.6s ease-in-out infinite; }
.library-zzz-2 { animation: library-zzz 3.6s ease-in-out 0.5s infinite; }
.library-zzz-3 { animation: library-zzz 3.6s ease-in-out 1s infinite; }
@keyframes library-startle-fx {
  0%   { opacity: 0; transform: translateY(4px) scale(0.6); }
  30%  { opacity: 1; transform: translateY(0) scale(1.1); }
  70%  { opacity: 1; transform: translateY(0) scale(1); }
  100% { opacity: 0; transform: translateY(-3px) scale(0.9); }
}
.library-startle-fx { transform-box: fill-box; transform-origin: 28px 0;
  animation: library-startle-fx 0.9s ease-out both; }

/* Hover signature — a PEEK OVER THE GLASSES: he tips his head forward-and-down a
   touch (as if lowering his book to peer over his reading glasses at you), then
   eases back, looping. Unhurried + bookish. GPU-only, eased. ~760ms. */
@keyframes library-hover {
  0%   { transform: rotate(0deg) translateY(0); }
  40%  { transform: rotate(4deg) translateY(2px); }
  68%  { transform: rotate(2deg) translateY(1px); }
  100% { transform: rotate(0deg) translateY(0); }
}
.library-hover { transform-origin: 28px 50px;
  animation: library-hover 0.76s ease-in-out infinite; }
`;

/** Library — reading glasses + open book on a warm rug; doze-startle. */
export const library: BooThemeConfig = {
  pose: "float",
  worn: <LibraryWorn />,
  held: <Book transform="translate(11 41) scale(0.86)" />,
  ground: <LibraryRug />,
  gagFx: libraryGag,
  reactionFx: libraryReaction,
  reactionClass: "boo-rx-shush",
  hoverClass: "library-hover",
  styles: STYLES,
};
