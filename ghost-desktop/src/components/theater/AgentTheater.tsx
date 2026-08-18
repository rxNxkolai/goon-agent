/**
 * AgentTheater — the shell. Hosts the world switcher, the right control panel
 * (summary / filters / drill-in), status badges, and the empty/offline
 * overlays. Worlds are interchangeable WorldComponents driven by one shared
 * normalized model and one render budget.
 *
 * The shell owns empty/offline states; worlds stay oblivious. Filtering is
 * applied here (the shell narrows the model and passes the narrowed copy), so
 * SceneProps stays clean.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheaterModel } from "./model/useTheaterModel";
import { useRenderBudget } from "./model/useRenderBudget";
import type { AgentEntity, AgentLifecycle, TheaterModel } from "./model/types";
import { ConstellationWorld } from "./worlds/ConstellationWorld";
import { AtelierWorld } from "./worlds/AtelierWorld";
import { ComingSoonStage } from "./ComingSoonStage";
import { WORLDS, type WorldComponent, type WorldId } from "./worlds/SceneProps";
import "./theater.css";

const WORLD_COMPONENTS: Record<WorldId, WorldComponent | null> = {
  constellation: ConstellationWorld,
  atelier: AtelierWorld,
  pixel: null, // Phase 2
  mission: null, // Phase 2
};

const STORAGE_WORLD = "ghost.theater.world";

type LifeFilter = "all" | "working" | "waiting" | "done" | "failed";
const LIFE_FILTERS: { id: LifeFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "working", label: "Working" },
  { id: "waiting", label: "Waiting" },
  { id: "done", label: "Done" },
  { id: "failed", label: "Failed" },
];

const LIFECYCLE_LABEL: Record<AgentLifecycle, string> = {
  idle: "Ready",
  working: "Working",
  waiting: "Waiting on you",
  done: "Delivered",
  failed: "Needs attention",
  offline: "Resting",
};

function readTheme(): string {
  if (typeof document === "undefined") return "vance";
  return document.documentElement.getAttribute("data-theme") || "vance";
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/** Narrow the model to the active filter without mutating the original. */
function applyFilter(
  model: TheaterModel,
  life: LifeFilter,
  roles: Set<string>,
): TheaterModel {
  if (life === "all" && roles.size === 0) return model;
  const agents = model.agents.filter((a) => {
    if (life !== "all" && a.lifecycle !== life) return false;
    if (roles.size > 0 && !roles.has(a.role)) return false;
    return true;
  });
  const ids = new Set(agents.map((a) => a.id));
  const links = model.links.filter((l) => ids.has(l.from) && ids.has(l.to));
  return { ...model, agents, links };
}

export function AgentTheater() {
  const { model, approve, skip, refreshApprovals } = useTheaterModel();
  const budget = useRenderBudget(model);

  const [world, setWorld] = useState<WorldId>(() => {
    const saved = (typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_WORLD)) as WorldId | null;
    return saved && WORLDS.some((w) => w.id === saved) ? saved : "constellation";
  });
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [lifeFilter, setLifeFilter] = useState<LifeFilter>("all");
  const [roleFilter, setRoleFilter] = useState<Set<string>>(() => new Set());
  const [theme, setTheme] = useState<string>(() => readTheme());

  // Track app theme changes (data-theme on <html>).
  useEffect(() => {
    const obs = new MutationObserver(() => setTheme(readTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  // Measure the stage for the worlds.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const selectWorld = (id: WorldId) => {
    setWorld(id);
    try {
      localStorage.setItem(STORAGE_WORLD, id);
    } catch {
      /* noop */
    }
  };

  const roles = useMemo(() => Array.from(new Set(model.agents.map((a) => a.role))).sort(), [model.agents]);
  const filteredModel = useMemo(() => applyFilter(model, lifeFilter, roleFilter), [model, lifeFilter, roleFilter]);

  const selectedAgent: AgentEntity | null = useMemo(
    () => (selectedAgentId ? model.agents.find((a) => a.id === selectedAgentId) ?? null : null),
    [model.agents, selectedAgentId],
  );

  const WorldComp = WORLD_COMPONENTS[world];
  const isEmpty = model.agents.length === 0;
  const isOffline = model.connection === "offline";

  return (
    <div className="theater-root">
      {/* world switcher */}
      <div className="theater-switcher" role="tablist" aria-label="Visualization world">
        {WORLDS.map((w) => {
          const active = w.id === world;
          const soon = w.status === "soon";
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`theater-chip${active ? " theater-chip--active" : ""}${soon ? " theater-chip--soon" : ""}`}
              onClick={() => selectWorld(w.id)}
            >
              {w.label}
            </button>
          );
        })}
      </div>

      {/* stage */}
      <div className="theater-stage" ref={stageRef}>
        {WorldComp ? (
          <WorldComp
            model={filteredModel}
            width={size.w}
            height={size.h}
            paused={budget.paused}
            fps={budget.fps}
            reduceMotion={budget.reduceMotion}
            theme={theme}
            onSelectAgent={setSelectedAgentId}
            onSelectActivity={() => undefined}
            selectedAgentId={selectedAgentId}
          />
        ) : (
          <ComingSoonStage world={world} counts={model.counts} />
        )}

        {/* offline scrim over the frozen frame */}
        {isOffline && WorldComp && <div className="theater-scrim" aria-hidden />}

        {/* empty overlay */}
        {isEmpty && WorldComp && !isOffline && (
          <div className="theater-empty">
            <h2 className="theater-empty-title">Your theater is empty.</h2>
            <p className="theater-empty-line">Hire your first agent from the Team tab.</p>
            <button
              type="button"
              className="v-btn v-btn--primary v-focus"
              onClick={() => {
                window.dispatchEvent(new CustomEvent("ghost:theater:goto-team"));
              }}
            >
              Go to Team
            </button>
          </div>
        )}
      </div>

      {/* right control panel */}
      <aside className="theater-panel" aria-label="Theater controls">
        <section className="theater-panel-section">
          <div className="theater-counts">
            <Count label="agents" value={model.counts.agents} />
            <Count label="working" value={model.counts.working} tone="success" />
            <Count label="waiting" value={model.counts.waiting} tone="approval" />
            <Count label="running" value={model.counts.tasksRunning} />
            <Count label="awaiting you" value={model.counts.approvalsPending} tone="approval" />
          </div>
        </section>

        <section className="theater-panel-section">
          <div className="theater-panel-label">Filter</div>
          <div className="theater-filter-row">
            {LIFE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`theater-filter-chip${lifeFilter === f.id ? " theater-filter-chip--active" : ""}`}
                onClick={() => setLifeFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          {roles.length > 1 && (
            <div className="theater-filter-row theater-filter-row--roles">
              {roles.map((r) => {
                const on = roleFilter.has(r);
                return (
                  <button
                    key={r}
                    type="button"
                    className={`theater-filter-chip${on ? " theater-filter-chip--active" : ""}`}
                    onClick={() =>
                      setRoleFilter((prev) => {
                        const next = new Set(prev);
                        if (next.has(r)) next.delete(r);
                        else next.add(r);
                        return next;
                      })
                    }
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* legend */}
        {WorldComp && (
          <section className="theater-panel-section">
            <div className="theater-panel-label">Legend</div>
            <ul className="theater-legend">
              {WorldComp.meta.legend.map((entry, i) => (
                <li key={i} className="theater-legend-item">
                  <span className="theater-legend-swatch" style={{ background: entry.swatch }} aria-hidden />
                  <span>{entry.label}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* drill-in */}
        {selectedAgent && (
          <section className="theater-panel-section theater-drillin">
            <div className="theater-drillin-head">
              <div className="theater-drillin-name">{selectedAgent.name}</div>
              <button
                type="button"
                className="theater-drillin-close"
                aria-label="Close details"
                onClick={() => setSelectedAgentId(null)}
              >
                ×
              </button>
            </div>
            <div className="theater-drillin-meta">
              <span className="theater-drillin-role">{selectedAgent.role}</span>
              <span className={`theater-badge theater-badge--${selectedAgent.lifecycle}`}>
                {LIFECYCLE_LABEL[selectedAgent.lifecycle]}
              </span>
            </div>
            {selectedAgent.autonomyLevel && (
              <div className="theater-drillin-row">
                <span>autonomy</span>
                <span>{selectedAgent.autonomyLevel}</span>
              </div>
            )}
            {selectedAgent.taskKind && (
              <div className="theater-drillin-row">
                <span>task</span>
                <span>
                  {selectedAgent.taskKind}
                  {selectedAgent.taskPhase ? ` · ${selectedAgent.taskPhase}` : ""}
                </span>
              </div>
            )}
            {selectedAgent.progress !== null && (
              <div className="theater-progress">
                <div className="theater-progress-fill" style={{ width: `${Math.round(selectedAgent.progress * 100)}%` }} />
              </div>
            )}
            {(selectedAgent.costUsd > 0 || selectedAgent.elapsedS > 0) && (
              <div className="theater-drillin-row">
                <span>{selectedAgent.elapsedS > 0 ? `${selectedAgent.elapsedS}s` : ""}</span>
                <span>{selectedAgent.costUsd > 0 ? `$${selectedAgent.costUsd.toFixed(2)}` : ""}</span>
              </div>
            )}

            {/* recent activity for this agent */}
            <div className="theater-panel-label" style={{ marginTop: 10 }}>
              Recent
            </div>
            <ul className="theater-activity">
              {model.activity
                .filter((a) => a.agentId === selectedAgent.id)
                .slice(0, 6)
                .map((a) => (
                  <li key={a.id} className="theater-activity-item">
                    <span className="theater-activity-title">{a.title}</span>
                    <span className="theater-activity-time">{formatTime(a.at)}</span>
                  </li>
                ))}
            </ul>

            <div className="theater-drillin-actions">
              <button
                type="button"
                className="v-btn v-btn--ghost v-focus"
                onClick={() => window.dispatchEvent(new CustomEvent("ghost:theater:goto-team"))}
              >
                Open in Team
              </button>
              {selectedAgent.pendingApprovalId && (
                <>
                  <button
                    type="button"
                    className="v-btn v-btn--approval v-focus"
                    onClick={() => {
                      const id = selectedAgent.pendingApprovalId;
                      if (id) void approve(id);
                      refreshApprovals();
                    }}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="v-btn v-btn--ghost v-focus"
                    onClick={() => {
                      const id = selectedAgent.pendingApprovalId;
                      if (id) void skip(id);
                      refreshApprovals();
                    }}
                  >
                    Skip
                  </button>
                </>
              )}
            </div>
          </section>
        )}
      </aside>

      {/* status badges (bottom-left) */}
      <div className="theater-status">
        {isOffline ? (
          <span className="theater-banner">
            <span className="theater-banner__dot" aria-hidden />
            Reconnecting... as of {formatTime(model.lastUpdateAt)}
          </span>
        ) : model.connection === "degraded" ? (
          <span className="theater-banner">
            <span className="theater-banner__dot theater-banner__dot--degraded" aria-hidden />
            Some signals are quiet
          </span>
        ) : model.counts.working === 0 && model.counts.waiting === 0 && !isEmpty ? (
          <span className="theater-banner theater-banner--quiet">Quiet. Waiting for work.</span>
        ) : null}
      </div>
    </div>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: "success" | "approval" }) {
  return (
    <div className="theater-count">
      <span className={`theater-count-num${tone ? ` theater-count-num--${tone}` : ""}`}>{value}</span>
      <span className="theater-count-label">{label}</span>
    </div>
  );
}
