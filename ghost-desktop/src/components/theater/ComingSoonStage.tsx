/**
 * ComingSoonStage — the on-brand placeholder for Phase 2 worlds (Pixel Office,
 * Mission Control). Shows the live summary row at the top so the surface still
 * feels connected, a Cormorant heading, one line of copy, and a faint static
 * motif previewing the intent. No animation.
 */

import type { TheaterCounts } from "./model/types";
import type { WorldId } from "./worlds/SceneProps";

const COPY: Record<"pixel" | "mission", { label: string; line: string }> = {
  pixel: {
    label: "Pixel Office",
    line: "An AI-Town for your agents. Desks, walking, message bubbles on handoffs. Coming with the pixel engine.",
  },
  mission: {
    label: "Mission Control",
    line: "A left-to-right map of the whole run. Steps, branches, timings. Coming with the graph engine.",
  },
};

function PixelMotif() {
  return (
    <svg viewBox="0 0 120 80" className="theater-soon-motif" aria-hidden>
      {/* a tiny isometric desk */}
      <polygon points="20,46 60,26 100,46 60,66" />
      <polygon points="20,46 20,56 60,76 60,66" className="theater-soon-motif--shade" />
      <polygon points="100,46 100,56 60,76 60,66" className="theater-soon-motif--shade" />
    </svg>
  );
}

function MissionMotif() {
  return (
    <svg viewBox="0 0 140 70" className="theater-soon-motif" aria-hidden>
      {/* a faint DAG */}
      <circle cx="16" cy="35" r="7" />
      <circle cx="60" cy="18" r="7" />
      <circle cx="60" cy="52" r="7" />
      <circle cx="110" cy="35" r="7" />
      <line x1="23" y1="35" x2="53" y2="20" />
      <line x1="23" y1="35" x2="53" y2="50" />
      <line x1="67" y1="18" x2="103" y2="33" />
      <line x1="67" y1="52" x2="103" y2="37" />
    </svg>
  );
}

export function ComingSoonStage({ world, counts }: { world: WorldId; counts: TheaterCounts }) {
  if (world !== "pixel" && world !== "mission") return null;
  const copy = COPY[world];

  return (
    <div className="theater-soon">
      <div className="theater-soon-summary">
        <span>{counts.agents} agents</span>
        <span aria-hidden className="theater-soon-dot" />
        <span>{counts.tasksRunning} running</span>
        {counts.approvalsPending > 0 && (
          <>
            <span aria-hidden className="theater-soon-dot" />
            <span>{counts.approvalsPending} awaiting you</span>
          </>
        )}
      </div>

      <div className="theater-soon-card">
        <div className="theater-soon-motif-wrap">
          {world === "pixel" ? <PixelMotif /> : <MissionMotif />}
        </div>
        <h2 className="theater-soon-title">{copy.label}</h2>
        <p className="theater-soon-line">{copy.line}</p>
      </div>
    </div>
  );
}
