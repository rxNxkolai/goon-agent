/**
 * Atelier — a gallery workshop. Each agent is a craftsman at an easel; the
 * current task is a canvas that fills with a wash as progress climbs. Finished
 * work is framed on the back wall with a receipt placard. Waiting agents stand
 * at the curator desk holding a canvas. On-brand with the museum site.
 *
 * SVG/CSS only. Motion is CSS keyframes (brush bob) gated by the budget; no
 * per-frame JS is required, so this world ignores the rAF helper entirely.
 */

import { useMemo } from "react";
import type { AgentEntity, ActivityItem } from "../model/types";
import type { SceneProps, WorldComponent } from "./SceneProps";
import "./atelier.css";

const META: WorldComponent["meta"] = {
  id: "atelier",
  label: "Atelier",
  status: "live",
  legend: [
    { swatch: "var(--ink-2)", label: "easel = current task" },
    { swatch: "var(--success)", label: "canvas fill = progress" },
    { swatch: "var(--approval)", label: "curator desk = waiting for you" },
    { swatch: "var(--border-2)", label: "framed on wall = delivered" },
    { swatch: "var(--error)", label: "red tag = failed" },
  ],
};

function phaseLabel(a: AgentEntity): string {
  if (a.lifecycle === "waiting") return "Needs your approval";
  if (a.lifecycle === "failed") return "Did not finish";
  if (a.lifecycle === "done") return "Delivered";
  if (a.lifecycle === "working") return a.taskPhase || "Working";
  if (a.lifecycle === "offline") return "Resting";
  return "Ready";
}

/** A small composited craftsman + easel + canvas, all token-styled. */
function Station({
  agent,
  paused,
  reduceMotion,
  selected,
  onSelect,
}: {
  agent: AgentEntity;
  paused: boolean;
  reduceMotion: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const fill = agent.progress; // 0..1 or null
  const canvasH = 34;
  const washH = fill === null ? 0 : Math.round(fill * canvasH);
  const indeterminate = agent.lifecycle === "working" && fill === null;
  const animate = !paused && !reduceMotion;

  return (
    <button
      type="button"
      className={`atl-station atl-station--${agent.lifecycle}${selected ? " atl-station--selected" : ""}`}
      onClick={onSelect}
      aria-label={`${agent.name}, ${phaseLabel(agent)}`}
    >
      <svg viewBox="0 0 96 92" className="atl-figure" role="img" aria-hidden>
        {/* easel legs */}
        <line x1="30" y1="86" x2="18" y2="58" className="atl-easel" />
        <line x1="66" y1="86" x2="78" y2="58" className="atl-easel" />
        <line x1="48" y1="86" x2="48" y2="60" className="atl-easel" />
        {/* canvas board */}
        <rect x="26" y="22" width="44" height={canvasH + 6} rx="2" className="atl-canvas-frame" />
        {/* progress wash (grows from the bottom) */}
        {agent.lifecycle === "working" && !indeterminate && washH > 0 && (
          <rect x="28" y={22 + 4 + (canvasH - washH)} width="40" height={washH} className="atl-wash" />
        )}
        {indeterminate && (
          <rect
            x="28"
            y="26"
            width="40"
            height={canvasH}
            className={`atl-wash atl-wash--shimmer${animate ? "" : " atl-wash--paused"}`}
          />
        )}
        {/* the craftsman: a quiet figure with a bobbing arm when working */}
        <g
          className={`atl-craftsman${agent.lifecycle === "working" && animate ? " atl-craftsman--busy" : ""}`}
          style={{ fill: agent.accentHex }}
        >
          <circle cx="14" cy="40" r="6" className="atl-head" />
          <rect x="9" y="48" width="10" height="20" rx="4" className="atl-torso" />
          {/* brush arm reaching for the canvas */}
          <line x1="18" y1="52" x2="30" y2="44" className="atl-arm" />
        </g>
      </svg>
      <div className="atl-name">{agent.name}</div>
      <div className={`atl-phase atl-phase--${agent.lifecycle}`}>{phaseLabel(agent)}</div>
    </button>
  );
}

/** A framed, hung completion with a receipt placard. */
function FramedPiece({ item, agents }: { item: ActivityItem; agents: AgentEntity[] }) {
  const agent = item.agentId ? agents.find((a) => a.id === item.agentId) ?? null : null;
  return (
    <div className="atl-frame" title={item.title}>
      <div className="atl-frame-art" style={agent ? { background: `color-mix(in srgb, ${agent.accentHex} 22%, var(--bg-2))` } : undefined} />
      <div className="atl-placard">
        <span className="atl-placard-title">{agent?.name ?? "Delivered"}</span>
        <span className="atl-placard-sub">{item.detail || "finished a task"}</span>
      </div>
    </div>
  );
}

function AtelierWorldImpl(props: SceneProps) {
  const { model, paused, reduceMotion, selectedAgentId, onSelectAgent } = props;

  // Back-wall completions: most recent "done" activity, capped to ~12.
  const completions = useMemo(
    () => model.activity.filter((a) => a.kind === "task_done").slice(0, 12),
    [model.activity],
  );

  // Waiting agents migrate to the curator desk (rendered as a distinct lane).
  const waiting = model.agents.filter((a) => a.lifecycle === "waiting");
  const floor = model.agents.filter((a) => a.lifecycle !== "waiting");

  return (
    <div className="atl-stage">
      {/* Back wall — framed deliveries */}
      <div className="atl-wall" aria-label="Delivered work">
        {completions.length === 0 ? (
          <div className="atl-wall-empty">The wall is bare. Finished work hangs here.</div>
        ) : (
          completions.map((c) => <FramedPiece key={c.id} item={c} agents={model.agents} />)
        )}
      </div>

      <div className="atl-room">
        {/* Curator desk lane — waiting agents */}
        {waiting.length > 0 && (
          <div className="atl-curator" aria-label="Curator desk">
            <div className="atl-curator-label">Curator desk</div>
            <div className="atl-curator-row">
              {waiting.map((a) => (
                <Station
                  key={a.id}
                  agent={a}
                  paused={paused}
                  reduceMotion={reduceMotion}
                  selected={a.id === selectedAgentId}
                  onSelect={() => onSelectAgent(a.id)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Floor — every other agent at an easel */}
        <div className="atl-floor">
          {floor.map((a) => (
            <Station
              key={a.id}
              agent={a}
              paused={paused}
              reduceMotion={reduceMotion}
              selected={a.id === selectedAgentId}
              onSelect={() => onSelectAgent(a.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export const AtelierWorld = AtelierWorldImpl as WorldComponent;
AtelierWorld.meta = META;
