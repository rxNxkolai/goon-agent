/**
 * BooDock — the single mount point for Boo. Anchored to REAL chrome: it lives
 * inside AppShell's <main> (which is position:relative), pinned to the
 * lower-right of the content region — never floating in fixed px dead space and
 * always clear of the 220px sidebar. One placement rule for every theme; only
 * the per-theme CONTENT (prop / furniture / gag / FX) changes, sourced from the
 * booThemes registry.
 *
 * The dock chooses scale from the visit mode (perch = ambient, scene = the rare
 * full vignette) and hands BooScene already-resolved nodes. BooScene keeps every
 * piece in one SVG coordinate space, so nothing can desync from Boo.
 */
import type { ReactElement } from "react";
import { useTheme } from "../../../providers/useTheme";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { useBooVisit } from "./useBooVisit";
import { BooScene } from "./BooScene";
import { BOO_THEMES, type BooThemeConfig } from "./booThemes";

/**
 * Base click-reaction keyframes (animate the body <g>'s transform). A theme may
 * add its own via config.styles. While "reacting", BooScene disables the idle
 * bob so these play cleanly.
 */
const BASE_REACTIONS = `
@keyframes boo-rx-caught  { 0%{transform:scale(1);opacity:1;} 25%{transform:scale(1.08) rotate(-5deg);} 100%{transform:scale(0.45) translateY(8px);opacity:0;} }
.boo-rx-caught  { animation: boo-rx-caught 0.9s cubic-bezier(0.5,0,0.75,0) both; }
@keyframes boo-rx-catch   { 0%,100%{transform:translateY(0);} 35%{transform:translateY(-9px) rotate(-3deg);} 65%{transform:translateY(-3px);} }
.boo-rx-catch   { animation: boo-rx-catch 1s cubic-bezier(0.34,1.4,0.6,1) both; }
@keyframes boo-rx-bonk    { 0%,100%{transform:rotate(0deg);} 25%{transform:rotate(-8deg) translateY(2px);} 60%{transform:rotate(6deg);} }
.boo-rx-bonk    { animation: boo-rx-bonk 0.9s cubic-bezier(0.34,1.5,0.6,1) both; }
@keyframes boo-rx-spook   { 0%,100%{transform:translateX(0);} 20%{transform:translateX(-3px) rotate(-3deg);} 40%{transform:translateX(3px) rotate(3deg);} 60%{transform:translateX(-2px);} 80%{transform:translateX(2px);} }
.boo-rx-spook   { animation: boo-rx-spook 0.7s ease-in-out both; }
@keyframes boo-rx-shush   { 0%,100%{transform:rotate(0deg);} 40%{transform:rotate(7deg) translateX(2px);} }
.boo-rx-shush   { animation: boo-rx-shush 1s ease-in-out both; }
@keyframes boo-rx-sneeze  { 0%,100%{transform:translateY(0) rotate(0deg);} 30%{transform:translateY(-2px) rotate(-3deg);} 45%{transform:translateY(4px) rotate(4deg) scale(0.97);} }
.boo-rx-sneeze  { animation: boo-rx-sneeze 0.8s cubic-bezier(0.34,1.4,0.6,1) both; }
@keyframes boo-rx-reveal  { 0%{transform:scale(1);} 40%{transform:scale(1.12) translateY(-4px);} 100%{transform:scale(1);} }
.boo-rx-reveal  { animation: boo-rx-reveal 0.9s cubic-bezier(0.34,1.5,0.6,1) both; }
@keyframes boo-rx-sunburn { 0%{transform:translateY(0) scale(1);} 18%{transform:translateY(-16px) scale(1.06);} 38%{transform:translateY(-9px);} 60%{transform:translateY(-13px);} 100%{transform:translateY(0) scale(1);} }
.boo-rx-sunburn { animation: boo-rx-sunburn 1s cubic-bezier(0.34,1.5,0.6,1) both; }
@keyframes boo-rx-wave    { 0%,100%{transform:rotate(0deg);} 25%{transform:rotate(-10deg);} 55%{transform:rotate(8deg);} 80%{transform:rotate(-4deg);} }
.boo-rx-wave    { animation: boo-rx-wave 1s ease-in-out both; }
`;

/**
 * @param configOverride a fully-resolved BooThemeConfig (e.g. from a wardrobe
 *   loadout). When omitted, the dock uses the active theme's own config — so the
 *   home-view mount keeps working unchanged with no prop.
 */
export function BooDock({ configOverride, placement = "dock" }: { configOverride?: BooThemeConfig; placement?: "dock" | "stage" } = {}): ReactElement | null {
  const { activeId } = useTheme();
  const reduceMotion = usePrefersReducedMotion();
  const boo = useBooVisit(activeId);
  const cfg = configOverride ?? BOO_THEMES[activeId];
  if (!cfg) return null;

  const scale = boo.mode; // "perch" | "scene"
  // Boo always wears/holds his stuff and stands on his ground; only the gag FX
  // is reserved for the full "scene".
  const gagFx = scale === "scene" ? cfg.gagFx?.(boo.phase) : undefined;

  // "dock" pins Boo to the lower-right of the app content; "stage" centers and
  // enlarges him for the Personalize dressing room.
  const isStage = placement === "stage";
  const wrapperStyle = isStage
    ? { position: "relative" as const, zIndex: 2, pointerEvents: "none" as const,
        display: "flex", alignItems: "center", justifyContent: "center",
        transform: "scale(1.55)", transformOrigin: "center" }
    : { position: "absolute" as const, right: 22, bottom: 18, zIndex: 2, pointerEvents: "none" as const };

  return (
    <div aria-hidden="true" style={wrapperStyle}>
      <style
        dangerouslySetInnerHTML={{
          __html: BASE_REACTIONS + (cfg.hoverStyles ?? "") + (cfg.styles ?? ""),
        }}
      />
      <BooScene
        scale={scale}
        pose={cfg.pose}
        phase={boo.phase}
        pointer={boo.pointer}
        reduceMotion={reduceMotion}
        tint="var(--boo-tint, var(--accent))"
        ground={cfg.ground}
        worn={cfg.worn}
        held={cfg.held}
        gagFx={gagFx}
        reactionFx={boo.phase === "reacting" ? cfg.reactionFx : undefined}
        reactionClass={cfg.reactionClass}
        hoverClass={cfg.hoverClass}
        onClick={boo.onBooClick}
        style={isStage ? {} : { right: 0, bottom: 0 }}
      />
    </div>
  );
}
