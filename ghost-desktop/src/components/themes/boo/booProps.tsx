import type { ReactElement } from "react";

/**
 * Boo props — each is now an SVG <g> authored to drop INTO BooScene's shared
 * coordinate space (Boo's body is 0,0..56,68). A prop is positioned by a
 * `transform` (default places it sensibly relative to the body; a theme config
 * may override). Passing the prop as BooScene's `held` makes it a child of the
 * body group, so it tracks Boo's bob/recline/lookup automatically; passing it as
 * `furniture` keeps it static behind him.
 *
 * Shared visual language: stroke 2 (outline) / 1 (detail), round caps+joins,
 * filled silhouette + thin tint outline, CREAM (#EFE7D8) only for paper/glass,
 * one white spec highlight allowed for glass/metal. color tints per theme.
 */
const CREAM = "#EFE7D8";
const SHADOW = "drop-shadow(0 1.5px 2.5px rgba(0,0,0,0.12))";

export interface PropProps {
  color?: string;
  /** Override placement within Boo-space. Defaults to a per-prop sensible slot. */
  transform?: string;
}

const TINT = "var(--boo-tint, var(--accent))";

/** Wayfarer shades — sits over Boo's eyes (worn). */
export function Shades({ color = TINT, transform = "translate(8 22) scale(0.82)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <path d="M2 4 L17 3 L15 13 L4 13 Z" fill="#2a2536" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M23 3 L38 4 L36 13 L25 13 Z" fill="#2a2536" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 4 L23 4 M2 4 L-1 5 M38 4 L41 5" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 11 L9 5 M27 11 L31 5" fill="none" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" opacity="0.5" />
    </g>
  );
}

/** Telescope — tapered tube on an A-frame tripod, tilted up-right. Held. */
export function Telescope({ color = TINT, transform = "translate(34 14) scale(1.05)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <path d="M19 24 L11 38 M19 24 L27 38 M19 24 L19 38" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 30 L10 24 L33 8 L36 13 L13 29 Z" fill={color} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="35" cy="10" r="3.4" fill={CREAM} stroke={color} strokeWidth="2" />
      <circle cx="34" cy="9" r="0.9" fill="#ffffff" />
    </g>
  );
}

/** Striped reclined lounger on an A-frame. Furniture — static behind Boo. */
export function BeachChair({ color = TINT, transform = "translate(-20 16) scale(1.08)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <path d="M30 36 L48 54 M48 36 L30 54 M14 34 L7 53" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 38 L52 26 L66 8 L60 4 L48 20 L6 32 Z" fill={color} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16 33 L24 31 M28 30 L37 27.5 M41 26.5 L50 24" fill="none" stroke={CREAM} strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
    </g>
  );
}

/** Open book — two fanned page leaves. Held in front of Boo's lower body. */
export function Book({ color = TINT, transform = "translate(10 38) scale(0.95)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <path d="M18 6 C12 4 5 5 3 8 L3 22 C5 19 12 18 18 21 Z" fill={CREAM} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 6 C24 4 31 5 33 8 L33 22 C31 19 24 18 18 21 Z" fill={CREAM} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 6 L18 21" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round" opacity="0.5" />
      <path d="M7 11 L15 10 M7 15 L15 14.5 M21 10 L29 11 M21 14.5 L29 15" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round" opacity="0.5" />
    </g>
  );
}

/** Watering can — tilted to pour down-left into a rose head. Held. */
export function WateringCan({ color = TINT, transform = "translate(-8 34) scale(0.92)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <path d="M16 7 L31 11 C32 11.3 32.5 12.4 32 13.3 L26 26 C25.5 27 24.6 27.3 23.7 27 L12 23 C11 22.7 10.6 21.7 11 20.8 L15 8 C15.3 7.1 15.2 6.8 16 7 Z" fill={color} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13 19 L5 25 L3 28 L7 29 L9 26 L16 23 Z" fill={color} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 9 C27 5 33 14 28 19" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

/** Sketch pad — cream pad, clip, one loose doodle. Held. */
export function SketchPad({ color = TINT, transform = "translate(11 36) scale(0.95)" }: PropProps): ReactElement {
  return (
    <g transform={transform} style={{ filter: SHADOW }}>
      <rect x="5" y="6" width="24" height="22" rx="3" fill={CREAM} stroke={color} strokeWidth="2" strokeLinejoin="round" />
      <rect x="12" y="3" width="10" height="5" rx="2" fill={color} stroke={color} strokeWidth="2" strokeLinejoin="round" />
      <path d="M9 20 C12 13 15 24 18 16 C20 11 23 19 25 14" fill="none" stroke={color} strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
    </g>
  );
}
