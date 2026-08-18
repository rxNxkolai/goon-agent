# Boo — Wear + Play + Ground (unified scene model)

**Date:** 2026-06-06
**Status:** Approved, pre-implementation. Branch `claude/boo-wear-play-ground`.
**App:** `ghost-ai/ghost-desktop`. Builds on the composited single-SVG runtime (BooScene/BooDock).

## Problem (owner-reported)
Boo still looks broken. Two real bugs + a weak concept:
1. **Glasses render BEHIND Boo** — worn/held props are painted *before* the body layer in BooScene, so anything "worn" is occluded by the body.
2. **Weird eyes** — the catch-light uses `--boo-spec` (a dark tone on light-ink themes), punching a dark hole in the pale eye = a "donut".
3. **Floating / thin scenes** — Boo floats with only a soft drop-shadow; furniture (a chair) read as detached and half the themes had little going on.

## Direction (owner)
Re-concept every theme around a single model, using warm as the worked example:
**Boo WEARS something + PLAYS with something + STANDS ON a themed GROUND.**
Warm = swim trunks + shades (worn), a beach ball (held/play), on a sand mound (ground). No more chair.

## Design

### Structural fixes (BooScene)
- **Front layer:** render order becomes `ground (back, static)` → `body group { body+face, then WORN, then HELD }` → `gagFx` → `reactionFx`. Worn + held are children of the body group (track bob/pose) but painted **in front** of the body/face. Fixes the hidden-glasses bug.
- **Eyes — simple cute dots:** solid `--boo-ink` ovals (r≈3.6) with ONE small **white** glint (r≈0.9) at the top-left. Drop the `--boo-spec` dark catch-light (it caused the donut). Glint is always white + low-opacity so it reads as a glint on any body color, never a hole.
- **Ground:** new world-space slot rendered under Boo's feet (~y54+), behind the body, so he stands on a surface (sand/grass/rug/seabed). Replaces the per-theme `furniture` concept and the bare contact-shadow.
- Boo always renders his ground + worn + held when visible (perch and scene alike), so he never looks half-dressed/floating. `gagFx` still only plays in the full "scene".

### Config shape (`BooThemeConfig`) — simplified
```
pose: "float" | "lookup"        // (recline retired)
worn?:  ReactNode               // front, on the body (shades, trunks, hat, goggles)
held?:  ReactNode               // front, the play prop (beach ball, telescope, book)
ground?: ReactNode              // back, under the feet (sand, grass, rug, seabed)
gagFx?: (phase) => ReactNode    // ambient/idle gag (scene only)
reactionFx?: ReactNode          // click reaction
reactionClass?: string
styles?: string
```
Retire `furniture`, `perchHeld`, `sceneHeld`, `perchPose`. Authored in Boo-space (body 0,0..56,68; viewBox `-86 -54 230 168`). All slots are SVG `<g>`; keyframes theme-prefixed in `styles`, transform/opacity only.

### Per-theme map (locked)
| Theme | Wear | Play/Hold | Ground | pose | gag |
|---|---|---|---|---|---|
| warm | swim trunks + shades | beach ball | sand mound | float | sunburn (shades/trunks pop) |
| garden | straw sun hat | watering can | grass + soil patch | float | sneeze petals |
| cosmic | space goggles | telescope | moon rock / crater | lookup | comet bonk |
| night | nightcap | reaches for a star | dark hill ridge | lookup | catch-a-star |
| library | reading glasses | open book | small rug | float | doze z / shush |
| studio | beret | sketch pad + pencil | paint-splatter mat | float | idea bulb |
| flower | flower crown | a single bloom | grass patch | float | heart / petal bonk |
| ocean | snorkel mask | bubble + starfish | seabed sand + shell | float | curious fish / bubble puff |
| vance | — (clean) | tiny magnifier (optional) | soft shadow line | float | snoop "?" → poof |
| dark | — | small wave | minimal shadow disc | float | friendly wave |

Theme-specific worn/held/ground art is authored inline in each config `<g>` (shared `Shades/Telescope/Book/WateringCan/SketchPad` reused where they fit). Body, smile, belly-V unchanged. `--boo-ink` per-theme stays (face legibility). `--boo-spec` retired from use.

## Verification
`npm run build` (tsc) + `npm run lint` (≤ baseline 59/10) + `npm run screenshot` over all 10 themes with `BOO_FORCE` (then false). Strict react-hooks rules. Eyes/layering verified visually; each theme shows worn+held+ground grounded, glasses visibly in front.

## Rollout
P0 — Core: BooScene (front layer + eyes + ground), `types.ts` (new slots), BooDock (pass worn/held/ground), placeholder configs compile.
P1 — Swarm: rewrite all 10 configs to worn/held/ground per the table (parallel, one file each + shared new props).
P2 — Verify + merge.
