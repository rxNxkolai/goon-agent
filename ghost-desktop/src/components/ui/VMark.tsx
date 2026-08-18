/**
 * VMark — the Vance V-mark. ONE brand identity across app, website, and favicon:
 * the elegant Cormorant Garamond "V" (weight 300), rendered as SVG text so it
 * scales cleanly and inherits color for per-theme/per-section tinting.
 *
 * This is the canonical mark (see projects/vance-favicon.svg and the website's
 * components/brand/v-mark.tsx). The app previously drew a separate geometric
 * two-stroke glyph — a brand split — now reconciled to the serif V.
 *
 * `weight` is accepted for back-compat with older call sites and ignored.
 */

import type { CSSProperties } from "react";

interface VMarkProps {
  size?: number;
  /** accepted for back-compat with older call sites; ignored */
  weight?: number;
  /** wrap in the rounded-square brand container */
  boxed?: boolean;
  /** container background when boxed (defaults to ink) */
  boxBackground?: string;
  /** glyph color (defaults to currentColor; when boxed, defaults to the bg token) */
  color?: string;
  title?: string;
  style?: CSSProperties;
}

export function VMark({
  size = 20,
  boxed = false,
  boxBackground = "var(--ink)",
  color,
  title = "Vance",
  style,
}: VMarkProps) {
  // Glyph drawn smaller than its container when boxed, for app-icon presence.
  const glyphSize = boxed ? Math.round(size * 0.72) : size;
  const fill = color ?? (boxed ? "var(--bg)" : "currentColor");
  const glyph = (
    <svg
      width={glyphSize}
      height={glyphSize}
      viewBox="0 0 32 32"
      role="img"
      aria-label={title}
      style={{ display: "block", ...(boxed ? null : style) }}
    >
      <text
        x="16"
        y="25"
        textAnchor="middle"
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 300,
          fontSize: "28px",
          fill,
        }}
      >
        V
      </text>
    </svg>
  );

  if (!boxed) return glyph;

  return (
    <span
      aria-label={title}
      style={{
        width: size,
        height: size,
        // Slightly softer corner ratio reads more like a crafted app icon than
        // a hard chip at small sizes.
        borderRadius: Math.max(6, Math.round(size * 0.30)),
        background: boxBackground,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        ...style,
      }}
    >
      {glyph}
    </span>
  );
}
