/**
 * BooScene — the single-SVG composited mascot ("Wear + Play + Ground").
 *
 * ONE <svg>, ONE coordinate space ("Boo-space": body at 0,0..56,68). Layer
 * order (back → front):
 *   ground   — static, under his feet (sand / grass / rug)
 *   body <g> — bobs/poses; contains body+face, then WORN, then HELD (both
 *              painted IN FRONT of the face so glasses/props are visible and
 *              still track his motion)
 *   gagFx    — world-space idle/gag FX
 *   reactionFx — world-space click FX
 *
 * Eyes are simple solid `--boo-ink` dots with one small white glint (no dark
 * catch-light → no "donut"). Perch and scene share ONE viewBox/size so Boo
 * never pops; he always renders his ground+worn+held when visible.
 *
 * Strict react-hooks rules: gaze is computed in an effect (no ref reads / no
 * Math during render); reduced-motion is derived.
 */
import { useRef, useState, useEffect, type CSSProperties, type ReactNode, type ReactElement } from "react";

export type BooPhase = "hidden" | "entering" | "idle" | "reacting" | "leaving";
export type BooPose = "float" | "lookup";
export type BooScale = "perch" | "scene";

export interface BooSceneProps {
  scale: BooScale;
  pose: BooPose;
  phase: BooPhase;
  pointer: { x: number; y: number } | null;
  reduceMotion: boolean;
  tint?: string;
  /** <g> under the feet, static behind the body (sand/grass/rug). */
  ground?: ReactNode;
  /** <g> worn on the body — painted IN FRONT of body+face (shades/trunks/hat). */
  worn?: ReactNode;
  /** <g> the play prop — front (beach ball/telescope/book). */
  held?: ReactNode;
  /** <g> world-space gag FX (droplets, Z's, hearts). Scene only. */
  gagFx?: ReactNode;
  /** <g> world-space click-reaction FX. Shown only while phase==="reacting". */
  reactionFx?: ReactNode;
  /** animation class applied to the body group on "reacting". */
  reactionClass?: string;
  /** per-theme animation class applied to the inner wrapper while hovered (idle only). */
  hoverClass?: string;
  onClick?: () => void;
  style?: CSSProperties;
}

// ONE frame for both scales: the body stays put; scene just fades gag FX in.
const BOX = "-86 -54 230 168";
const W = 230;
const H = 168;

const KEYFRAMES = `
@keyframes booFloat  { 0%,100%{transform:translateY(0) rotate(0deg);} 50%{transform:translateY(-6px) rotate(-1.5deg);} }
@keyframes booLookup { 0%,100%{transform:translateY(0) rotate(-7deg);} 50%{transform:translateY(-4px) rotate(-8deg);} }
@keyframes booIn     { from{opacity:0;transform:translateY(14px) scale(0.9);} to{opacity:1;transform:translateY(0) scale(1);} }
@keyframes booOut    { from{opacity:1;transform:translateY(0) scale(1);} to{opacity:0;transform:translateY(10px) scale(0.92);} }
@keyframes booFxIn   { from{opacity:0;} to{opacity:1;} }
`;

export function BooScene({
  scale, pose, phase, pointer, reduceMotion, tint = "var(--boo-tint, var(--accent))",
  ground, worn, held, gagFx, reactionFx, reactionClass, hoverClass, onClick, style,
}: BooSceneProps): ReactElement | null {
  const bodyRef = useRef<SVGGElement | null>(null);
  const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hovered, setHovered] = useState<boolean>(false);

  // Eye gaze toward the cursor — measured in an effect (reading layout during
  // render is disallowed). rAF defers the measure off the render pass.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (!pointer || reduceMotion || !bodyRef.current) { setGaze({ x: 0, y: 0 }); return; }
      const r = bodyRef.current.getBoundingClientRect();
      const dx = pointer.x - (r.left + r.width / 2);
      const dy = pointer.y - (r.top + r.height / 2);
      const dd = Math.hypot(dx, dy) || 1;
      setGaze({ x: (dx / dd) * 2, y: (dy / dd) * 1.6 });
    });
    return () => cancelAnimationFrame(raf);
  }, [pointer, reduceMotion]);

  if (phase === "hidden") return null;

  const enterAnim =
    reduceMotion ? "none"
    : phase === "entering" ? "booIn 460ms cubic-bezier(0.16,1,0.3,1) both"
    : phase === "leaving" ? "booOut 420ms ease-in both"
    : undefined;

  const bobAnim =
    reduceMotion || phase !== "idle" ? "none"
    : pose === "lookup" ? "booLookup 5s ease-in-out infinite"
    : "booFloat 4.5s ease-in-out infinite";

  // lookup rests the gaze baseline UP even with no cursor; cursor nudges on top.
  const gy = pose === "lookup" ? Math.max(-5.5, Math.min(-2, -4 + gaze.y)) : gaze.y;

  const isScene = scale === "scene";
  const fxFade = reduceMotion ? undefined : "booFxIn 520ms ease 120ms both";

  // Hover signature move — only while he's a settled, clickable resident: idle
  // phase, motion allowed, a theme actually provides a hover class, and the
  // pointer is over his hit-area. Lives on a SEPARATE inner <g> so its transform
  // composes ON TOP of the body bob (never fights it) and the transition below
  // keeps the rest/hover hand-off from ever snapping.
  const hoverActive = !reduceMotion && phase === "idle" && hovered && !!hoverClass;
  const interactive = !!onClick;

  return (
    <div
      style={{ position: "absolute", pointerEvents: "none", animation: enterAnim, lineHeight: 0, ...style }}
    >
      <style dangerouslySetInnerHTML={{ __html: KEYFRAMES }} />
      <svg width={W} height={H} viewBox={BOX} aria-hidden="true" style={{ overflow: "visible" }}>
        {/* Ground — Boo stands on it (behind the body). */}
        {ground}

        <g
          ref={bodyRef}
          className={phase === "reacting" ? reactionClass : undefined}
          onClick={onClick}
          onMouseEnter={interactive && !reduceMotion ? () => setHovered(true) : undefined}
          onMouseLeave={interactive && !reduceMotion ? () => setHovered(false) : undefined}
          style={{
            animation: bobAnim,
            transformOrigin: "28px 60px",
            transformBox: "fill-box",
            pointerEvents: onClick ? "auto" : "none",
            cursor: onClick ? "pointer" : "default",
          } as CSSProperties}
        >
          {/* Hover wrapper — carries the per-theme signature move on a SEPARATE
              <g> so its transform composes on top of the body bob. The transition
              eases the rest⇄hover hand-off so a state change can never snap. */}
          <g
            className={hoverActive ? hoverClass : undefined}
            style={{
              // No transform-box here: the hover classes author their
              // transform-origin in Boo user-space units (e.g. "28px 54px"), so
              // we keep the default view-box mapping. The transition eases the
              // rest⇄hover hand-off so a state change can never snap.
              transition: reduceMotion ? undefined : "transform 240ms var(--ease, cubic-bezier(0.16,1,0.3,1))",
            } as CSSProperties}
          >
            <g style={{ filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.14)) drop-shadow(0 5px 10px rgba(0,0,0,0.10))" }}>
              <path
                d="M28 6 C16 6 11 16 11 28 L11 52 C11 58 14 58 16.5 54 C18.5 50.5 21.5 50.5 23.5 54 C25.5 57.5 30.5 57.5 32.5 54 C34.5 50.5 37.5 50.5 39.5 54 C42 58 45 58 45 52 L45 28 C45 16 40 6 28 6 Z"
                fill={tint}
                stroke="rgba(0,0,0,0.10)"
                strokeWidth="1"
              />
              <path d="M23 50 L28 56 L33 50" fill="none" stroke="var(--boo-ink, #1a1622)" strokeWidth="2"
                    strokeLinecap="round" strokeLinejoin="round" opacity="0.28" />
              {/* Eyes — simple solid dots + one small white glint (no donut). */}
              <g transform={`translate(${gaze.x} ${gy})`}>
                <circle cx="22" cy="30" r="3.6" fill="var(--boo-ink, #1a1622)" />
                <circle cx="34" cy="30" r="3.6" fill="var(--boo-ink, #1a1622)" />
                <circle cx="20.9" cy="28.7" r="0.95" fill="#fff" opacity="0.85" />
                <circle cx="32.9" cy="28.7" r="0.95" fill="#fff" opacity="0.85" />
              </g>
              <path d="M24 38 Q28 42 32 38" fill="none" stroke="var(--boo-ink, #1a1622)" strokeWidth="2" strokeLinecap="round" />
            </g>

            {/* Worn + held — IN FRONT of the body/face, still tracking his motion. */}
            {worn}
            {held}
          </g>
        </g>

        {isScene && gagFx && <g style={{ animation: fxFade }}>{gagFx}</g>}
        {phase === "reacting" && reactionFx}
      </svg>
    </div>
  );
}
