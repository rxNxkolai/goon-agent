/**
 * Dark — clean, simple dark mode. No atmosphere, no easter-egg flourish.
 *
 * Boo himself is mounted globally by <BooDock> (and his Dark content — idle
 * twinkle + friendly wave — lives in booThemes/dark.tsx). This personality has
 * nothing of its own to draw, so it renders an inert overlay purely to keep the
 * ThemePersonality dispatcher's contract valid.
 */
import type { ReactElement } from "react";

export function DarkPersonality(): ReactElement {
  return (
    <div
      aria-hidden
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 1 }}
    />
  );
}
