/**
 * Vance v3 — Home / Workspace view.
 * Idle: centered greeting + compose card + quick actions + weather context.
 * Active: condensed greeting + thread + sticky compose.
 */
import { useMemo, useRef, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  IconMoon, IconCloudRain, IconSnowflake, IconCloudStorm, IconCloud, IconSun,
  IconMail, IconWorld, IconCalendar, IconClipboardList,
  IconChevronDown, IconPaperclip, IconMicrophone, IconCheck,
} from "@tabler/icons-react";

const VANCE_DEFAULT_ID = "vance-default";
const VANCE_DEFAULT = {
  id: VANCE_DEFAULT_ID,
  name: "Vance",
  role: "Lead agent",
  initial: "V",
};
import { useChat } from "../../hooks/useChat";
import { PromptAssist } from "../composer/PromptAssist";
import { useAgents } from "../../hooks/useAgents";
import { useTheme } from "../../providers/useTheme";
import { ScrollArea } from "../ui/ScrollArea";
import type { Agent } from "../../types/agents";
import { useGoogle } from "../../hooks/useGoogle";
import { useActiveTasks } from "../../hooks/useActiveTasks";
import { useTasksV2 } from "../../hooks/useTasksV2";
import { useProjects } from "../../hooks/useProjects";
import { useSettings } from "../../hooks/useSettings";
import { Markdown } from "../ui/Markdown";
import { VMark } from "../ui/VMark";
import { ThinkingStream } from "../vance/ThinkingStream";
import { ExecutionTimeline, type TimelinePhase, type TimelineStatus } from "../vance/ExecutionTimeline";
import { useExecutionStream, type StreamEvent, type LiveWorkflowState } from "../../hooks/useExecutionStream";
import { BrowserPreview, browserPreviewPropsFromState } from "../browser/BrowserPreview";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { toast } from "../../lib/uiEvents";

/** Map live SSE execution events to the honest vertical timeline phases. */
function mapStreamToPhases(events: StreamEvent[]): TimelinePhase[] {
  const phases: TimelinePhase[] = [];
  for (const e of events) {
    const ts = new Date((e.timestamp || 0) * 1000).toISOString();
    switch (e.event_type) {
      case "workflow_started":
        phases.push({ id: e.event_id, kind: "received", ts, label: e.summary || "Task accepted" });
        break;
      case "step_started":
        phases.push({ id: e.event_id, kind: "tool_call", ts, label: e.summary || e.tool_name || "Working", toolName: e.tool_name || undefined });
        break;
      case "step_waiting_approval":
        phases.push({ id: e.event_id, kind: "awaiting_approval", ts, label: e.summary || "Waiting for your approval" });
        break;
      case "step_failed":
        phases.push({ id: e.event_id, kind: "failed", ts, label: e.summary || "Step failed", toolName: e.tool_name || undefined });
        break;
      case "workflow_completed":
        phases.push({ id: e.event_id, kind: "completed", ts, label: e.summary || "Completed" });
        break;
      case "workflow_failed":
        phases.push({ id: e.event_id, kind: "failed", ts, label: e.summary || "Failed" });
        break;
      default:
        break;
    }
  }
  return phases;
}

function mapStreamStatus(s: LiveWorkflowState["status"]): TimelineStatus {
  if (s === "completed") return "completed";
  if (s === "failed" || s === "timeout") return "failed";
  return "running";
}

/** Typographic Vance identity that heads each assistant turn (no avatar logo). */
function VanceTurnHeader({ live }: { live?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
      <span style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 16, letterSpacing: "-0.01em", color: "var(--ink)", lineHeight: 1 }}>Vance</span>
      <span style={{ flex: 1, height: 1, background: "linear-gradient(90deg, var(--border) 0%, transparent 100%)" }} />
      {live && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span aria-hidden className="v-breath" style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--ink)" }} />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-3)" }}>working</span>
        </span>
      )}
    </div>
  );
}

type WeatherCondition = "clear" | "rain" | "snow" | "storm" | "cloud" | null;
interface WeatherState {
  city: string | null;
  condition: WeatherCondition;
  isNight: boolean;
}
function mapWeatherCode(code: number): WeatherCondition {
  if (code === 0) return "clear";
  if ([1, 2, 3, 45, 48].includes(code)) return "cloud";
  if ([61, 63, 65, 80, 81, 82].includes(code)) return "rain";
  if ([71, 73, 75, 77].includes(code)) return "snow";
  if ([95, 96, 99].includes(code)) return "storm";
  return null;
}
function WeatherIcon({ w }: { w: WeatherState }) {
  const style = { color: "var(--ink-3)" } as React.CSSProperties;
  if (w.isNight && w.condition !== "rain" && w.condition !== "snow" && w.condition !== "storm") {
    return <IconMoon size={14} stroke={1.5} style={style} />;
  }
  switch (w.condition) {
    case "rain":  return <IconCloudRain size={14} stroke={1.5} style={style} />;
    case "snow":  return <IconSnowflake size={14} stroke={1.5} style={style} />;
    case "storm": return <IconCloudStorm size={14} stroke={1.5} style={style} />;
    case "cloud": return <IconCloud size={14} stroke={1.5} style={style} />;
    case "clear": return <IconSun size={14} stroke={1.5} style={style} />;
    default:      return null;
  }
}

interface Props {
  session: Session | null;
  getAuthHeaders: () => Record<string, string>;
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export function WorkspaceView({ session, getAuthHeaders }: Props) {
  const chat = useChat(session, getAuthHeaders);
  const google = useGoogle(session, getAuthHeaders);
  const projects = useProjects();
  const active = useActiveTasks();
  const tasksV2 = useTasksV2();
  const { settings } = useSettings();
  const agentsHook = useAgents();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chat.messages.length]);

  const hasMessages = chat.messages.length > 0;
  const activeRunning = useMemo(() => active.filter((t) => t.status === "running" || t.status === "paused"), [active]);

  // Personalized placeholder rotation: pull 3 most recent task titles.
  const recentTaskTitles = useMemo(() => {
    return tasksV2.tasks
      .slice()
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .map((t) => t.title)
      .filter((s): s is string => Boolean(s && s.trim().length > 0))
      .slice(0, 3);
  }, [tasksV2.tasks]);

  // Weather + location (Layer 3C)
  const [weather, setWeather] = useState<WeatherState>(() => {
    const h = new Date().getHours();
    return { city: null, condition: null, isNight: h >= 20 || h < 6 };
  });
  useEffect(() => {
    if (!navigator.geolocation) return;
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (cancelled) return;
        const { latitude, longitude } = pos.coords;
        try {
          const [wxRes, geoRes] = await Promise.all([
            fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true`),
            fetch(`https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`, { headers: { "Accept-Language": "en" } }),
          ]);
          const wx = (await wxRes.json()) as { current_weather?: { weathercode?: number; is_day?: number } };
          const geo = (await geoRes.json()) as { address?: { city?: string; town?: string; village?: string } };
          const code = wx.current_weather?.weathercode ?? 0;
          const isDay = wx.current_weather?.is_day === 1;
          const city = geo.address?.city ?? geo.address?.town ?? geo.address?.village ?? null;
          if (cancelled) return;
          setWeather({ city, condition: mapWeatherCode(code), isNight: !isDay });
        } catch {
          /* leave fallback */
        }
      },
      () => { /* denied — keep fallback */ },
      { timeout: 8000, maximumAge: 600_000 },
    );
    return () => { cancelled = true; };
  }, []);

  // Live execution stream — connect to the SSE feed for the active turn and
  // resolve the "Working on it…" placeholder into the real outcome on terminal.
  const exec = useExecutionStream();
  const connectedRef = useRef<string | null>(null);
  const resolvedRef = useRef<string | null>(null);
  useEffect(() => {
    const rid = chat.activeRequestId;
    if (rid && connectedRef.current !== rid) {
      connectedRef.current = rid;
      exec.connect(rid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.activeRequestId]);
  useEffect(() => () => { exec.disconnect(); }, []); // close the stream on unmount
  useEffect(() => {
    const rid = chat.activeRequestId;
    const s = exec.state.status;
    if (rid && (s === "completed" || s === "failed" || s === "timeout") && resolvedRef.current !== rid) {
      resolvedRef.current = rid;
      const term = [...exec.state.events].reverse().find(
        (e) => e.event_type === "workflow_completed" || e.event_type === "workflow_failed");
      // Prefer a human-written summary. Fall back to a calm, honest line, never
      // a raw technical error string surfaced as the assistant's reply.
      const friendlyFail = s === "timeout"
        ? "That took longer than expected and timed out. Try again, or add a faster model key in Settings."
        : "That didn't finish. Give it another go in a moment.";
      const text = term?.summary && term.summary.trim()
        ? term.summary
        : (s === "completed" ? "Done." : friendlyFail);
      chat.resolveStreamReply(rid, text, s === "completed");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exec.state.status]);

  // Stop the in-flight task: hit the public cancel endpoint, resolve the
  // placeholder honestly, and close the stream.
  const stopActiveTask = (taskId: string) => {
    const rid = chat.activeRequestId;
    fetch(`${BACKEND_BASE_URL}/api/v3/tasks/${taskId}/cancel`, { method: "POST" }).catch(() => {});
    if (rid) chat.resolveStreamReply(rid, "Stopped.", false);
    exec.disconnect();
  };

  const send = (override?: string) => {
    const sel = settings.provider || settings.model
      ? { provider: settings.provider ?? null, model: settings.model ?? null }
      : null;
    const ev = { preventDefault: () => undefined } as React.FormEvent;
    chat.onSend(ev, sel, undefined, projects.projectContext, override);
  };

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg)" }}>
      {hasMessages ? (
        <>
          {/* Condensed breadcrumb */}
          <div style={{ padding: "16px 40px 8px", display: "flex", alignItems: "center", gap: 10, borderBottom: "0.5px solid var(--border)" }}>
            <span style={{ fontSize: 11, color: "var(--ink-3)", letterSpacing: "0.06em", textTransform: "uppercase" }}>{greeting()}</span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            {projects.activeProject && <>
              <span style={{ color: "var(--ink-4)" }}>·</span>
              <span style={{ fontSize: 11, color: "var(--ink-2)" }}>{projects.activeProject.name}</span>
            </>}
          </div>

          {/* Thread — no message-side logo. Assistant turns are headed by the
              typographic Vance wordmark; user turns are a refined bubble. */}
          <ScrollArea contentStyle={{ padding: "24px 40px 12px" }} deps={[chat.messages.length]}>
            <div style={{ maxWidth: "var(--content-wide)", margin: "0 auto", display: "flex", flexDirection: "column", gap: 24 }}>
              {chat.messages.map((m, i) => (
                <div key={i} className="ghost-message-in">
                  {m.role === "user" ? (
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <div className="v-glass-strong v-elevate" style={{ color: "var(--ink)", borderRadius: "16px 16px 4px 16px", padding: "12px 16px", maxWidth: "76%", fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                        {m.content}
                      </div>
                    </div>
                  ) : (m.live && m.requestId === chat.activeRequestId) ? (
                    <div style={{ minWidth: 0 }}>
                      <VanceTurnHeader live={exec.state.status === "running" || exec.state.status === "waiting"} />
                      {(() => {
                        const meta = exec.state.meta;
                        const taskId = exec.state.events.find((e) => e.workflow_id)?.workflow_id;
                        const running = exec.state.status === "running" || exec.state.status === "waiting";
                        const chips: string[] = [];
                        if (meta.agent) chips.push(meta.agent);
                        if (meta.mode) chips.push(meta.mode.replace(/_/g, " "));
                        if (typeof meta.costUsd === "number") chips.push(meta.costUsd <= 0 ? "free" : `$${meta.costUsd.toFixed(4)}`);
                        if (chips.length === 0 && !running) return null;
                        return (
                          <div style={{ display: "flex", alignItems: "center", gap: 6, margin: "0 0 10px", flexWrap: "wrap" }}>
                            {chips.map((c) => (
                              <span key={c} style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--ink-3)", border: "0.5px solid var(--border)", borderRadius: 999, padding: "2px 8px" }}>{c}</span>
                            ))}
                            <span style={{ flex: 1 }} />
                            {running && taskId && (
                              <button type="button" onClick={() => stopActiveTask(taskId)}
                                style={{ appearance: "none", cursor: "pointer", fontFamily: "var(--font-ui)", fontSize: 11, fontWeight: 500, color: "var(--ink)", background: "transparent", border: "0.5px solid var(--ink)", borderRadius: 999, padding: "3px 12px" }}>
                                Stop
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      {exec.state.events.length > 0 ? (
                        <ExecutionTimeline
                          phases={mapStreamToPhases(exec.state.events)}
                          status={mapStreamStatus(exec.state.status)}
                          currentPhaseId={(exec.state.status === "running" || exec.state.status === "waiting")
                            ? mapStreamToPhases(exec.state.events).slice(-1)[0]?.id
                            : undefined}
                        />
                      ) : (
                        <ThinkingStream message={chat.messages[i - 1]?.content ?? ""} activity={[]} />
                      )}
                      <BrowserPreview
                        {...browserPreviewPropsFromState(exec.state, exec.state.status === "running" || exec.state.status === "waiting")}
                        style={{ marginTop: 10 }}
                      />
                      {exec.state.liveStatus && (exec.state.status === "running" || exec.state.status === "waiting") && (
                        <div style={{ marginTop: 8, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-3)" }}>
                          {exec.state.liveStatus}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ minWidth: 0 }}>
                      <VanceTurnHeader />
                      <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--ink)" }}>
                        <Markdown text={m.content} />
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {chat.isLoading && !chat.messages.some((m) => m.live) && (
                <div className="v-rise-sm">
                  <VanceTurnHeader live />
                  <ThinkingStream message={chat.messages[chat.messages.length - 1]?.role === "user" ? chat.messages[chat.messages.length - 1]?.content ?? "" : ""} activity={chat.activityFeed} />
                </div>
              )}
              <div ref={endRef} />
            </div>
          </ScrollArea>

          {/* Sticky compose */}
          <div style={{ padding: "12px 40px 20px", borderTop: "0.5px solid var(--border)", background: "var(--bg)" }}>
            <div style={{ maxWidth: "var(--content-wide)", margin: "0 auto" }}>
              <ComposeCard input={chat.input} setInput={chat.setInput} onSend={() => send()} disabled={chat.isLoading} agents={agentsHook.agents} defaultAgentId={agentsHook.defaultAgentId} extraPlaceholders={recentTaskTitles} />
            </div>
          </div>
        </>
      ) : (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "0 40px", paddingTop: "18vh", gap: 20, background: "var(--bg)", overflowY: "auto", position: "relative" }}>
          {/* Weather overlays */}
          {weather.condition === "rain" && <RainOverlay />}
          {weather.condition === "snow" && <SnowOverlay />}

          {/* Greeting */}
          <div style={{ width: "100%", maxWidth: 640, animation: "ghostFadeIn 400ms ease-out both" }}>
            <p style={{ fontSize: 11, color: "var(--ink-3)", margin: "0 0 8px", letterSpacing: "0.04em", display: "flex", alignItems: "center", gap: 8 }}>
              <span>{weather.city ? `${weather.city} · ` : ""}{new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
              <WeatherIcon w={weather} />
            </p>
            <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 36, lineHeight: 1.1, letterSpacing: "-0.01em", color: "var(--ink)", margin: 0 }}>
              {greeting()}.
            </h1>
            <p style={{ fontSize: 14, color: "var(--ink-2)", margin: "8px 0 0", lineHeight: 1.5, maxWidth: 520, textWrap: "pretty" }}>
              Tell Vance what to get done. It researches, drafts, browses, and runs the steps for you. <span style={{ color: "var(--ink-3)" }}>It checks with you before anything risky.</span>
            </p>
          </div>

          {/* Compose card */}
          <div style={{ width: "100%", maxWidth: 640 }}>
            <ComposeCard input={chat.input} setInput={chat.setInput} onSend={() => send()} disabled={chat.isLoading} agents={agentsHook.agents} defaultAgentId={agentsHook.defaultAgentId} extraPlaceholders={recentTaskTitles} />
          </div>

          {/* Quick action pills */}
          <QuickActions
            googleConnected={google.googleConnected}
            setInput={chat.setInput}
          />

          {/* In progress */}
          {(activeRunning.length > 0 || tasksV2.activeCount > 0) && (
            <div style={{ width: "100%", maxWidth: 640 }}>
              <Section label="In progress">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {activeRunning.slice(0, 4).map((t) => (
                    <div key={t.id} className="v-card" style={{ padding: "12px 14px", display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--accent)" }} className="ghost-pulse" />
                      <span style={{ fontSize: 13, color: "var(--ink)", flex: 1 }}>{t.kind === "triage" ? "Inbox triage" : "Task"}</span>
                      <span className="vance-dots" style={{ fontSize: 11, color: "var(--ink-3)", fontFamily: "var(--font-mono)" }}>running</span>
                    </div>
                  ))}
                  {tasksV2.activeCount > 0 && activeRunning.length === 0 && (
                    <div className="v-card" style={{ padding: "12px 14px", fontSize: 12, color: "var(--ink-2)" }}>
                      {tasksV2.activeCount} task{tasksV2.activeCount === 1 ? "" : "s"} running
                    </div>
                  )}
                </div>
              </Section>
            </div>
          )}

        </div>
      )}
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="v-section-label" style={{ marginBottom: 10 }}>
        {label}
      </div>
      {children}
    </section>
  );
}

/* ── Quick actions (Layer 3D) ───────────────────────────────────────────── */
/** Double-bezel feature tile: outer tray (.v-tile) + inner core (.v-tile-core),
 *  icon recessed in its own boxed well, Cormorant title, Geist subtitle. The
 *  icon well brightens on hover so the tile reads engaged, not flat. */
function QuickTile({ icon, title, sub, onClick }: {
  icon: React.ReactNode; title: string; sub: string; onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="v-tile v-card-pressable v-focus"
      aria-label={title}
      style={{ display: "block", width: "100%", textAlign: "left", padding: 5, background: "var(--bg-2)", cursor: "pointer" }}
    >
      <div className="v-tile-core" style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "13px 14px" }}>
        <span
          aria-hidden
          style={{
            width: 34, height: 34, flexShrink: 0, borderRadius: 9,
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            background: hover ? "var(--surface)" : "var(--bg-3)",
            border: "0.5px solid var(--border)",
            color: hover ? "var(--ink)" : "var(--ink-2)",
            boxShadow: hover ? "inset 0 1px 0 var(--glass-hi), var(--shadow-1)" : "inset 0 1px 0 var(--glass-hi)",
            transition: "background var(--dur-2) var(--ease-soft), color var(--dur-2) var(--ease-soft), box-shadow var(--dur-2) var(--ease-soft)",
          }}
        >
          {icon}
        </span>
        <div style={{ minWidth: 0, paddingTop: 1 }}>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 16, lineHeight: 1.15, letterSpacing: "-0.005em", color: "var(--ink)" }}>{title}</div>
          <div style={{ fontFamily: "var(--font-ui)", fontWeight: 400, fontSize: 12, lineHeight: 1.35, color: "var(--ink-3)", marginTop: 2 }}>{sub}</div>
        </div>
      </div>
    </button>
  );
}

function QuickActions({ googleConnected, setInput }: { googleConnected: boolean; setInput: (v: string) => void }) {
  const h = new Date().getHours();
  const iconStyle: React.CSSProperties = { color: "currentColor", flexShrink: 0 };
  const tiles: { id: string; icon: React.ReactNode; title: string; sub: string; onClick: () => void }[] = [];
  if (!googleConnected) {
    // Honest tile: Gmail may not be connectable on this build, but Vance can
    // still triage the inbox through the browser. Seed that real task instead of
    // routing to a connect page that says it can't connect.
    tiles.push({ id: "gmail", icon: <IconMail size={18} stroke={1.5} style={iconStyle} />, title: "Triage my inbox", sub: "Vance reads it in the browser", onClick: () => setInput("Open Gmail in the browser and triage my inbox: summarize what needs a reply.") });
  }
  tiles.push({ id: "browse", icon: <IconWorld size={18} stroke={1.5} style={iconStyle} />, title: "Browse the web", sub: "Research a topic", onClick: () => setInput("Browse the web for ") });
  if (h < 10) {
    tiles.push({ id: "plan", icon: <IconCalendar size={18} stroke={1.5} style={iconStyle} />, title: "Plan my day", sub: "Build a focus schedule", onClick: () => setInput("Help me plan today") });
  }
  if (h >= 17) {
    tiles.push({ id: "summary", icon: <IconClipboardList size={18} stroke={1.5} style={iconStyle} />, title: "End of day summary", sub: "Recap accomplishments", onClick: () => setInput("Summarize what was accomplished today") });
  }
  tiles.splice(3);
  if (tiles.length === 0) return null;
  // 3-up where space allows; tiles flow into available width without stretching to fill.
  return (
    <div style={{ width: "100%", maxWidth: 640, display: "grid", gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))`, gap: 10 }}>
      {tiles.map((t) => (
        <QuickTile key={t.id} icon={t.icon} title={t.title} sub={t.sub} onClick={t.onClick} />
      ))}
    </div>
  );
}

/* ── Weather overlays (Layer 3C) ────────────────────────────────────────── */
function RainOverlay() {
  const drops = useMemo(() => (
    Array.from({ length: 30 }, (_, i) => ({
      left: Math.random() * 100,
      height: 12 + Math.random() * 20,
      delay: Math.random() * 2,
      duration: 0.6 + Math.random() * 0.8,
      opacity: 0.15 + Math.random() * 0.2,
      key: i,
    }))
  ), []);
  return (
    <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 0, overflow: "hidden" }}>
      {drops.map((d) => (
        <div
          key={d.key}
          style={{
            position: "absolute",
            top: 0,
            left: `${d.left}%`,
            width: 1,
            height: d.height,
            background: "var(--ink-4)",
            opacity: d.opacity,
            animation: `vanceRain ${d.duration}s linear ${d.delay}s infinite`,
          }}
        />
      ))}
    </div>
  );
}
function SnowOverlay() {
  const flakes = useMemo(() => (
    Array.from({ length: 30 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 2,
      duration: 1.5 + Math.random() * 1.5,
      opacity: 0.3 + Math.random() * 0.3,
      key: i,
    }))
  ), []);
  return (
    <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 0, overflow: "hidden" }}>
      {flakes.map((f) => (
        <div
          key={f.key}
          style={{
            position: "absolute",
            top: 0,
            left: `${f.left}%`,
            width: 3,
            height: 3,
            borderRadius: "50%",
            background: "var(--ink-3)",
            opacity: f.opacity,
            animation: `vanceSnow ${f.duration}s linear ${f.delay}s infinite`,
          }}
        />
      ))}
    </div>
  );
}

function hexAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function ComposeMicroDecoration({ themeId }: { themeId: string }) {
  // Theme-specific tiny decoration in compose card top-right.
  const style: React.CSSProperties = { position: "absolute", top: 10, right: 14, pointerEvents: "none", zIndex: 0 };
  switch (themeId) {
    case "garden":
      return (
        <span style={style}>
          <svg width="8" height="8" viewBox="0 0 24 24" fill="#3B6D11" style={{ opacity: 0.2, animation: "vanceRotateSlow 12s linear infinite", transformOrigin: "center" }}>
            <path d="M12 2c-3 4-3 10 0 12 3-2 3-8 0-12z" />
          </svg>
        </span>
      );
    case "flower":
      return (
        <span style={style}>
          <svg width="8" height="8" viewBox="0 0 24 24" fill="#C4447A" style={{ opacity: 0.2, animation: "vanceRotateSlow 12s linear infinite", transformOrigin: "center" }}>
            <circle cx="12" cy="12" r="3" />
            <circle cx="12" cy="5" r="3" />
            <circle cx="12" cy="19" r="3" />
            <circle cx="5" cy="12" r="3" />
            <circle cx="19" cy="12" r="3" />
          </svg>
        </span>
      );
    case "cosmic":
      return (
        <span style={style}>
          <svg width="8" height="8" viewBox="0 0 24 24" fill="#9B59F5" style={{ opacity: 0.3, animation: "vanceRotateSlow 12s linear infinite", transformOrigin: "center" }}>
            <path d="M12 0L14 10L24 12L14 14L12 24L10 14L0 12L10 10z" />
          </svg>
        </span>
      );
    case "night":
      return (
        <span style={{ ...style, opacity: 0.25 }}>
          <IconMoon size={12} stroke={1.5} style={{ color: "var(--ink-4)" }} />
        </span>
      );
    default:
      return null;
  }
}

function AnimatedPlaceholder({ active, extras }: { active: boolean; extras: string[] }) {
  const tagged = useRotatingPlaceholder(active, extras);
  const phase = tagged.startsWith("__out__") ? "out" : "in";
  const text = tagged.replace(/^__(in|out)__/, "");
  if (!active) return null;
  return (
    <div
      aria-hidden
      style={{
        position: "absolute",
        top: 14,
        left: 16,
        fontSize: 14,
        fontFamily: "var(--font-ui)",
        color: "var(--ink-3)",
        pointerEvents: "none",
        zIndex: 0,
        animation: phase === "out"
          ? "vancePlaceholderOut 300ms ease-out forwards"
          : "vancePlaceholderIn 300ms ease-out forwards",
      }}
    >
      {text}
    </div>
  );
}

const BASE_PLACEHOLDERS = [
  "Research something for me.",
  "Draft an email to…",
  "Open an app and…",
  "Summarize my inbox.",
  "Plan tomorrow.",
  "Find the cheapest…",
  "Write a report on…",
];

function useRotatingPlaceholder(active: boolean, extras: string[]): string {
  const pool = useMemo(() => {
    const merged = [...BASE_PLACEHOLDERS, ...extras.filter(Boolean)];
    return Array.from(new Set(merged));
  }, [extras]);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"in" | "out">("in");
  useEffect(() => {
    if (!active) return;
    const cycle = () => {
      setPhase("out");
      window.setTimeout(() => {
        setIdx((i) => (i + 1) % pool.length);
        setPhase("in");
      }, 300);
    };
    const t = window.setInterval(cycle, 3500);
    return () => window.clearInterval(t);
  }, [active, pool.length]);
  return `__${phase}__${pool[idx % pool.length]}`;
}

function ComposeCard({ input, setInput, onSend, disabled, agents, defaultAgentId, extraPlaceholders }: {
  input: string;
  setInput: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
  agents: Agent[];
  defaultAgentId: string | null;
  extraPlaceholders: string[];
}) {
  const [focused, setFocused] = useState(false);
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(defaultAgentId);
  const { activeId: themeId } = useTheme();
  const pickerWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!agentPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (pickerWrapRef.current && !pickerWrapRef.current.contains(e.target as Node)) setAgentPickerOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [agentPickerOpen]);

  const enabledAgents = useMemo(() => agents.filter((a) => a.enabled), [agents]);
  // S2: Vance is the default; null/"vance-default" means Vance is selected.
  const isVanceSelected = !selectedAgentId || selectedAgentId === VANCE_DEFAULT_ID;
  const selectedAgent: Agent | null = useMemo(() => {
    if (isVanceSelected) return null;
    return enabledAgents.find((a) => a.id === selectedAgentId) ?? null;
  }, [enabledAgents, selectedAgentId, isVanceSelected]);

  return (
    <div
      className="v-glass-strong"
      style={{
        position: "relative",
        padding: "14px 16px",
        borderRadius: 16,
        border: focused ? "0.5px solid var(--ink)" : "0.5px solid var(--glass-border)",
        boxShadow: focused
          ? "inset 0 1px 0 var(--glass-hi), 0 0 0 1.5px color-mix(in srgb, var(--ink) 70%, transparent), var(--shadow-pop)"
          : "inset 0 1px 0 var(--glass-hi), var(--shadow-2)",
        transform: focused ? "translateY(-1px)" : "translateY(0)",
        transition: "border-color var(--dur-2) var(--ease-soft), box-shadow var(--dur-2) var(--ease-soft), transform var(--dur-2) var(--ease-soft)",
      }}
    >
      <ComposeMicroDecoration themeId={themeId} />
      <AnimatedPlaceholder
        active={!input && !focused}
        extras={extraPlaceholders}
      />
      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (input.trim()) onSend();
          }
        }}
        rows={1}
        style={{
          width: "100%",
          border: "none",
          outline: "none",
          resize: "none",
          background: "transparent",
          fontSize: 14,
          fontFamily: "var(--font-ui)",
          color: "var(--ink)",
          caretColor: "var(--ink)",
          minHeight: 24,
          maxHeight: 160,
          position: "relative",
          zIndex: 1,
        }}
      />

      {/* Bottom row */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, position: "relative" }}>
        {/* Prompt-assist: one-tap rewrite / simplify / shorten of the draft */}
        <PromptAssist text={input} onApply={setInput} variant="compose" />
        {/* Agent switcher chip (Vance default at index 0) */}
        <div ref={pickerWrapRef} style={{ position: "relative" }}>
          <button
            className="v-focus"
            onClick={() => setAgentPickerOpen((v) => !v)}
            aria-label="Switch agent"
            aria-haspopup="listbox"
            aria-expanded={agentPickerOpen}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "2px 8px 2px 2px",
              background: agentPickerOpen ? "var(--bg-2)" : "transparent",
              border: "0.5px solid var(--border)",
              borderRadius: 999,
              cursor: "pointer",
              fontFamily: "var(--font-ui)",
              transition: "background var(--dur-1) var(--ease-soft), border-color var(--dur-1) var(--ease-soft)",
            }}
            onMouseEnter={(e) => { if (!agentPickerOpen) { e.currentTarget.style.background = "var(--bg-2)"; e.currentTarget.style.borderColor = "var(--border-2)"; } }}
            onMouseLeave={(e) => { if (!agentPickerOpen) { e.currentTarget.style.background = "transparent"; e.currentTarget.style.borderColor = "var(--border)"; } }}
          >
            {isVanceSelected ? (
              <VanceAvatar size={26} />
            ) : (
              <span style={{
                width: 26,
                height: 26,
                borderRadius: "50%",
                background: hexAlpha(selectedAgent?.accent_hex ?? "#1A1916", 0.15),
                color: selectedAgent?.accent_hex,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12,
                fontWeight: 500,
              }}>
                {((selectedAgent?.name[0]) || "?").toUpperCase()}
              </span>
            )}
            <span style={{ fontSize: 12, color: "var(--ink-2)" }}>
              {isVanceSelected ? VANCE_DEFAULT.name : (selectedAgent?.name ?? "Vance")}
            </span>
            <IconChevronDown size={12} stroke={1.5} style={{ color: "var(--ink-3)", transform: agentPickerOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 220ms cubic-bezier(0.16,1,0.3,1)" }} />
          </button>
          {agentPickerOpen && (
            <div className="ghost-scale-in" style={{
              position: "absolute",
              bottom: 36,
              left: 0,
              width: 260,
              maxHeight: 320,
              overflowY: "auto",
              background: "var(--surface)",
              border: "0.5px solid var(--border)",
              borderRadius: 10,
              padding: "4px 0",
              zIndex: 50,
            }}>
              <PickerRow
                avatar={<VanceAvatar size={28} />}
                name="Vance"
                role="Lead agent"
                selected={isVanceSelected}
                onClick={() => { setSelectedAgentId(VANCE_DEFAULT_ID); setAgentPickerOpen(false); }}
              />
              {enabledAgents.length > 0 && (
                <div style={{ height: "0.5px", background: "var(--border)", margin: "2px 0" }} />
              )}
              {enabledAgents.map((a) => (
                <PickerRow
                  key={a.id}
                  avatar={
                    <span style={{
                      width: 28,
                      height: 28,
                      borderRadius: "50%",
                      background: hexAlpha(a.accent_hex, 0.15),
                      color: a.accent_hex,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      fontWeight: 500,
                      flexShrink: 0,
                    }}>
                      {(a.name[0] || "?").toUpperCase()}
                    </span>
                  }
                  name={a.name}
                  role={a.role}
                  selected={a.id === selectedAgentId}
                  onClick={() => { setSelectedAgentId(a.id); setAgentPickerOpen(false); }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Divider */}
        <span style={{ width: 1, height: 16, background: "var(--border)" }} />

        {/* Attach */}
        <button className="v-icon-btn sm v-focus v-tip" onClick={() => toast("File attachments coming soon")} aria-label="Attach" data-tip="Attach">
          <span className="v-icon-glyph"><IconPaperclip size={16} stroke={1.5} /></span>
        </button>

        {/* Voice */}
        <button className="v-icon-btn sm v-focus v-tip" onClick={() => toast("Voice input coming soon")} aria-label="Voice" data-tip="Voice">
          <span className="v-icon-glyph"><IconMicrophone size={16} stroke={1.5} /></span>
        </button>

        <span style={{ flex: 1 }} />

        {/* Send — circular icon-action with lifting micro-interaction (.v-send) */}
        <button
          onClick={onSend}
          disabled={disabled || !input.trim()}
          aria-label="Send"
          className="v-send v-focus"
          style={{ width: 32, height: 32, borderRadius: "50%" }}
        >
          {disabled ? (
            <span aria-hidden className="v-breath" style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--bg)" }} />
          ) : (
            <svg width="13" height="13" viewBox="0 0 12 12" fill="none">
              <path d="M6 10V2M6 2L2 6M6 2L10 6" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          )}
        </button>
      </div>

    </div>
  );
}

function VanceAvatar({ size }: { size: number }) {
  return <VMark size={size} boxed />;
}

function PickerRow({ avatar, name, role, selected, onClick }: {
  avatar: React.ReactNode;
  name: string;
  role: string;
  selected: boolean;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <button
      className="v-focus"
      onClick={onClick}
      role="option"
      aria-selected={selected}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        height: 40,
        padding: "0 12px",
        background: hover ? "var(--bg-2)" : "transparent",
        border: "none",
        cursor: "pointer",
        textAlign: "left",
        transition: "background 100ms ease",
      }}
    >
      {avatar}
      <span style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <span style={{ fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: 13, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
        <span style={{ fontFamily: "var(--font-ui)", fontWeight: 400, fontSize: 11, color: "var(--ink-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{role}</span>
      </span>
      {selected && <IconCheck size={14} stroke={1.8} color="var(--success)" />}
    </button>
  );
}
