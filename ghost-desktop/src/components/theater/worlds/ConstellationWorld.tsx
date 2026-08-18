/**
 * Constellation — agents as celestial bodies, sub-agents orbit the orchestrator
 * star. SVG/CSS only. Pulses travel handoff links; completions flare; failures
 * dim to a red ember; waiting agents wear an amber halo near the centre.
 *
 * All continuous motion runs through one budget-gated rAF loop. Discrete
 * lifecycle changes animate via CSS transitions (event-driven, not frame-driven)
 * so they still play even when fps is throttled.
 */

import { useMemo, useRef, useState } from "react";
import { useAnimationFrame } from "../model/useAnimationFrame";
import type { AgentEntity } from "../model/types";
import type { SceneProps, WorldComponent } from "./SceneProps";
import "./constellation.css";

// stable hash -> [0,1) so a body's seed angle never jumps between renders.
function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

function orbitRadius(level: string | undefined, base: number): number {
  // More autonomy => wider orbit, so hierarchy reads at a glance.
  switch (level) {
    case "AUTO_MEDIUM":
      return base * 1.32;
    case "AUTO_SAFE":
      return base * 1.0;
    default:
      return base * 0.72; // ASK_ALWAYS / unknown: tight orbit
  }
}

function bodyColor(a: AgentEntity): string {
  switch (a.lifecycle) {
    case "working":
      return "var(--ink)";
    case "waiting":
      return "var(--approval)";
    case "done":
      return "var(--success)";
    case "failed":
      return "var(--error)";
    case "offline":
      return "var(--ink-4)";
    default:
      return "var(--ink-3)";
  }
}

const META: WorldComponent["meta"] = {
  id: "constellation",
  label: "Constellation",
  status: "live",
  legend: [
    { swatch: "var(--ink)", label: "central star = orchestrator" },
    { swatch: "var(--ink-3)", label: "orbit = reports to" },
    { swatch: "var(--approval)", label: "amber halo = waiting for you" },
    { swatch: "var(--success)", label: "flare = completed" },
    { swatch: "var(--error)", label: "red ember = failed" },
  ],
};

function ConstellationWorldImpl(props: SceneProps) {
  const { model, width, height, paused, fps, reduceMotion, selectedAgentId, onSelectAgent } = props;
  const [phase, setPhase] = useState(0); // rotation accumulator (radians)
  const phaseRef = useRef(0);

  useAnimationFrame(
    (dt) => {
      if (reduceMotion) return; // discrete-only when reduced motion
      phaseRef.current = (phaseRef.current + dt * 0.00012) % (Math.PI * 2);
      setPhase(phaseRef.current);
    },
    { fps, paused },
  );

  const cx = width / 2;
  const cy = height / 2;
  const baseRadius = Math.max(80, Math.min(width, height) * 0.32);

  const orchestrator = useMemo(
    () => model.agents.find((a) => a.parentId === null) ?? model.agents[0] ?? null,
    [model.agents],
  );

  // Position every child on its ring, seeded so it never jumps.
  const placed = useMemo(() => {
    const children = model.agents.filter((a) => a.id !== orchestrator?.id);
    return children.map((a, i) => {
      const seed = hash01(a.id);
      const spread = children.length > 0 ? (i / children.length) * Math.PI * 2 : 0;
      const angle0 = seed * Math.PI * 2 + spread;
      const r = orbitRadius(a.autonomyLevel, baseRadius);
      // recently-active bodies orbit a touch faster
      const speed = 1 + a.recencyScore * 1.6;
      const angle = angle0 + phase * speed;
      return { agent: a, x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
    });
  }, [model.agents, orchestrator?.id, baseRadius, cx, cy, phase]);

  const posById = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    if (orchestrator) m.set(orchestrator.id, { x: cx, y: cy });
    for (const p of placed) m.set(p.agent.id, { x: p.x, y: p.y });
    return m;
  }, [placed, orchestrator, cx, cy]);

  if (width === 0 || height === 0) return <div className="cst-stage" aria-hidden />;

  return (
    <div className="cst-stage">
      <svg width={width} height={height} role="img" aria-label="Constellation of your agents">
        <defs>
          <filter id="cst-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3.2" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* org links (faint) */}
        {model.links
          .filter((l) => l.kind === "org")
          .map((l) => {
            const from = posById.get(l.from);
            const to = posById.get(l.to);
            if (!from || !to) return null;
            return (
              <line
                key={l.id}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className="cst-link"
              />
            );
          })}

        {/* handoff pulses */}
        {model.links
          .filter((l) => l.kind === "handoff" && l.active)
          .map((l) => {
            const from = posById.get(l.from);
            const to = posById.get(l.to);
            if (!from || !to) return null;
            return (
              <g key={l.id}>
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  className="cst-link cst-link--handoff"
                />
                <circle r={3.4} className="cst-pulse" fill="var(--success)">
                  {!reduceMotion && !paused && (
                    <animateMotion
                      dur="1.4s"
                      repeatCount="indefinite"
                      path={`M ${from.x} ${from.y} L ${to.x} ${to.y}`}
                    />
                  )}
                </circle>
              </g>
            );
          })}

        {/* orchestrator star */}
        {orchestrator && (
          <g
            className="cst-body cst-body--star"
            transform={`translate(${cx} ${cy})`}
            onClick={() => onSelectAgent(orchestrator.id)}
            role="button"
            aria-label={`${orchestrator.name}, orchestrator`}
          >
            <circle r={18} filter="url(#cst-glow)" fill="var(--ink)" className="cst-star-core" />
            <circle r={26} className="cst-star-ring" />
            <text y={42} className="cst-label cst-label--star">
              {orchestrator.name}
            </text>
          </g>
        )}

        {/* child bodies */}
        {placed.map(({ agent, x, y }) => {
          const selected = agent.id === selectedAgentId;
          const r = 7 + agent.recencyScore * 4;
          return (
            <g
              key={agent.id}
              className={`cst-body cst-body--${agent.lifecycle}${selected ? " cst-body--selected" : ""}`}
              transform={`translate(${x} ${y})`}
              onClick={() => onSelectAgent(agent.id)}
              role="button"
              aria-label={`${agent.name}, ${agent.lifecycle}`}
            >
              {agent.lifecycle === "waiting" && <circle r={r + 8} className="cst-halo" />}
              {agent.lifecycle === "done" && <circle r={r} className="cst-flare" />}
              <circle
                r={r}
                fill={bodyColor(agent)}
                filter={agent.recencyScore > 0.2 ? "url(#cst-glow)" : undefined}
                className="cst-dot"
              />
              {agent.lifecycle === "working" && agent.progress !== null && (
                <circle
                  r={r + 4}
                  className="cst-progress"
                  pathLength={100}
                  strokeDasharray={`${Math.round(agent.progress * 100)} 100`}
                />
              )}
              {agent.lifecycle === "working" && agent.progress === null && (
                <circle r={r + 4} className="cst-progress cst-progress--indeterminate" pathLength={100} strokeDasharray="22 100" />
              )}
              <text y={r + 16} className="cst-label">
                {agent.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const ConstellationWorld = ConstellationWorldImpl as WorldComponent;
ConstellationWorld.meta = META;
