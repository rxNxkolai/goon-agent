/**
 * ScreenViewVignette - the breathing full-desktop signal for screen-view mode.
 *
 * Rendered ONLY on the screen-view route (main.tsx branches on ?screenview=true).
 * Its window is a separate full-screen, transparent, click-through, always-on-top
 * Electron window (see createScreenViewWindow in electron/main.cjs). When Vance
 * is watching the screen, this paints a soft breathing blue edge-glow over the
 * whole desktop plus a small "VANCE IS VIEWING YOUR SCREEN" status chip, so the
 * user always knows the screen is being shared. It is purely a signal: pointer
 * events pass straight through to whatever is underneath.
 *
 * Self-contained: it injects its own keyframes and forces a transparent page, so
 * it does not depend on the overlay stylesheet. Honors prefers-reduced-motion.
 * Colors use the screen-view blue family (kept distinct from ochre trust cues).
 * House style: no em dashes.
 */

import type { CSSProperties } from "react";

const STYLE = `
  html.screenview-root, html.screenview-root body, body.screenview-root {
    background: transparent !important; overflow: hidden; margin: 0;
  }
  @keyframes vanceBreathe { 0%, 100% { opacity: 0.32; } 50% { opacity: 0.85; } }
  @media (prefers-reduced-motion: reduce) {
    .sv-vignette, .sv-dot { animation: none !important; opacity: 0.6 !important; }
  }
`;

const vignette: CSSProperties = {
  position: "fixed",
  inset: 0,
  pointerEvents: "none",
  zIndex: 1,
  boxShadow:
    "inset 0 0 0 2px rgba(150,210,255,0.55), inset 0 0 140px 6px rgba(96,180,255,0.55)",
  animation: "vanceBreathe 3.4s ease-in-out infinite",
};

const chipWrap: CSSProperties = {
  position: "fixed",
  top: 26,
  left: "50%",
  transform: "translateX(-50%)",
  zIndex: 2,
  pointerEvents: "none",
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "6px 13px",
  borderRadius: 999,
  background: "rgba(12,16,24,0.4)",
  backdropFilter: "blur(14px)",
  WebkitBackdropFilter: "blur(14px)",
  border: "1px solid rgba(150,210,255,0.4)",
};

const dot: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: "50%",
  background: "#8fd0ff",
  boxShadow: "0 0 10px #8fd0ff",
  animation: "vanceBreathe 3.4s ease-in-out infinite",
};

const caption: CSSProperties = {
  fontFamily: "var(--font-mono, 'Geist Mono', ui-monospace, monospace)",
  fontSize: 10.5,
  letterSpacing: "0.06em",
  color: "#dbeeff",
};

export function ScreenViewVignette() {
  return (
    <>
      <style>{STYLE}</style>
      <div className="sv-vignette" style={vignette} aria-hidden="true" />
      <div style={chipWrap} role="status" aria-live="polite">
        <span className="sv-dot" style={dot} aria-hidden="true" />
        <span style={caption}>VANCE IS VIEWING YOUR SCREEN</span>
      </div>
    </>
  );
}

export default ScreenViewVignette;
