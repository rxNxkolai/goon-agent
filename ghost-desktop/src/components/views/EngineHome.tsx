/**
 * EngineHome — the dashboard Home (working brief 2026-07-17, Phase 1).
 *
 * Layout per the brief: 46px top bar (title, live clock, sandbox pill,
 * ghost new-session), a 640px main column, 25px greeting with time bands,
 * the composer card with labeled Model and Effort controls, one centered
 * chip row, and activity sections with uppercase labels, mono counts, and
 * a flex-filling hairline. States come from one source of truth
 * (engineHome.helpers): held tasks live in the Governor count only,
 * backlog never renders here, one time format per state.
 *
 * chat mode still embeds WorkspaceView so sending stays real; its re-skin
 * is a later phase.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { IconArrowUp, IconChevronLeft, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { WorkspaceView } from "./WorkspaceView";
import { EffortDial } from "../engine/EffortDial";
import { GovernorTray } from "../engine/GovernorTray";
import { ModelSelect } from "../engine/ModelSelect";
import { PlusMenu } from "../engine/PlusMenu";
import { ReceiptPanel } from "../engine/ReceiptPanel";
import { burnTone, clusterModel, formatUsd, moveIndex, spendRingDash, tailTimeLabel, type EffortLevel } from "../engine/engineLogic";
import { useTaskBurn } from "../../hooks/useTaskBurn";
import { useTaskLogTail } from "../../hooks/useTaskLogTail";
import {
  displayName, greetingWord, mapActivityRows, mapAwayRuns,
  overnightFinished, type ActivityRow,
} from "./engineHome.helpers";
import { useAutonomy } from "../../hooks/useAutonomy";
import { useScheduler } from "../../hooks/useScheduler";
import { useTriggers } from "../../hooks/useTriggers";
import { useTasksV2 } from "../../hooks/useTasksV2";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals } from "../../hooks/useBridgeApprovals";
import { openCommandPalette, requestOpenReceipt, toast } from "../../lib/uiEvents";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";

interface Props {
  session: Session;
  getAuthHeaders: () => Record<string, string>;
}

const CHIPS = [
  "Summarize my inbox and draft the replies",
  "Research a topic and file a cited brief",
  "Build a page from live data",
  "Tidy my Downloads and log every move",
];

const EFFORT_KEY = "vance:effort-pref";
const MODEL_KEY = "vance:model-id";
const LEGACY_MODEL_KEY = "vance:model-pref";
const LEGACY_MODEL_MAP: Record<string, string> = {
  auto: "auto", "eco local": "qwen2.5-local", "standard cloud": "auto",
};

function storedModelId(): string {
  try {
    const v2 = localStorage.getItem(MODEL_KEY);
    if (v2) return v2;
    const legacy = localStorage.getItem(LEGACY_MODEL_KEY);
    if (legacy && LEGACY_MODEL_MAP[legacy]) return LEGACY_MODEL_MAP[legacy];
  } catch { /* noop */ }
  return "auto";
}
function storedPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function navigate(view: string): void {
  window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view } }));
}

function Odo({ n }: { n: number }) {
  const digits = String(Math.max(0, n)).split("");
  return (
    <span className="eng-odo" aria-label={String(n)}>
      {digits.map((d, i) => (
        <i key={`${digits.length}-${i}`} style={{ transform: `translateY(-${Number(d) * 1.1}em)` }}>
          {Array.from({ length: 10 }, (_, k) => <span key={k}>{k}</span>)}
        </i>
      ))}
    </span>
  );
}

function SectionHeader({ label, count, action }: {
  label: string;
  count: number;
  action?: { text: string; count?: number; live?: boolean; onClick: () => void };
}) {
  return (
    <div className="eng-sec">
      <span className="eng-sec-label">{label}</span>
      <span className="eng-sec-count"><Odo n={count} /></span>
      <span className="eng-sec-line" />
      {action && (
        <button type="button" className="eng-sec-action" onClick={action.onClick}>
          {action.live && <span className="eng-heldot" />}
          {action.count !== undefined && <Odo n={action.count} />}
          {action.text}
        </button>
      )}
    </div>
  );
}

function StateCell({ row }: { row: ActivityRow }) {
  if (row.kind === "running") return <span className="eng-pulsedot" />;
  if (row.kind === "done") return <span className="eng-check">✓</span>;
  return <span className="eng-dangerdot" />;
}

/**
 * Cold-start boot: 600ms of mono init lines, once per app session
 * (brief Phase 5). Lines state intent, never fake success ("connecting"
 * rather than "connected"). Skipped entirely under reduced motion.
 */
const BOOT_LINES = [
  "vance 0.2.0-beta",
  "engine ui",
  `connecting ${new URL(BACKEND_BASE_URL).host}`,
  "govern · execute · receipt",
];

function BootSequence({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const id = window.setTimeout(onDone, 950);
    return () => window.clearTimeout(id);
  }, [onDone]);
  return (
    <div className="eng-boot" aria-hidden="true">
      <div>
        {BOOT_LINES.map((l, i) => (
          <div key={l} className="eng-boot-line" style={{ "--d": `${i * 90}ms` } as React.CSSProperties}>
            {l}
          </div>
        ))}
      </div>
    </div>
  );
}

function shouldBoot(): boolean {
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    if (sessionStorage.getItem("vance:booted")) return false;
    sessionStorage.setItem("vance:booted", "1");
    return true;
  } catch {
    return false;
  }
}

/**
 * Live burn chip on a running row (brief Phase 5): the real receipt's
 * spend so far, gray under a cent, amber past it. Renders nothing when
 * the receipt carries no cost block.
 */
function RunningBurn({ taskId }: { taskId: string }) {
  const burn = useTaskBurn(taskId, true);
  if (!burn) return null;
  const tone = burnTone(burn.costUsd, "running");
  const label = burn.costUsd > 0 && burn.costUsd < 0.01 ? "<$0.01" : formatUsd(burn.costUsd);
  return (
    <span
      className={`eng-burn is-${tone}`}
      title={burn.isReal ? "Provider-reported spend" : "Estimated spend so far"}
    >
      {label}
    </span>
  );
}

function ActivityRowView({ row, onOpen, onReceipt, expanded, kbKey, extraClass = "" }: {
  row: ActivityRow;
  onOpen: () => void;
  /** Receipt link target; the link stops the row click so a running row can expand instead. */
  onReceipt?: () => void;
  expanded?: boolean;
  /** Anchor for j/k keyboard selection scrolling. */
  kbKey?: string;
  extraClass?: string;
}) {
  return (
    <div className={`eng-rowg${extraClass}`} role="button" tabIndex={0} onClick={onOpen}
      data-kbrow={kbKey}
      aria-expanded={row.kind === "running" ? Boolean(expanded) : undefined}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>
      <span className="eng-rowg-ind"><StateCell row={row} /></span>
      <span className="eng-rowg-name">
        {row.title}
        {row.reason && <i className="eng-rowg-tag">{row.reason}</i>}
      </span>
      <span className="eng-rowg-mid">
        {row.kind === "running" && <RunningBurn taskId={row.taskId} />}
        {row.kind === "running" && <span className="eng-shimmer" />}
        {row.rawStatus === "cost_capped" && onReceipt && (
          <button
            type="button"
            className="eng-stillgood"
            onClick={(e) => { e.stopPropagation(); onReceipt(); }}
          >
            Still good?
          </button>
        )}
        <span
          className="eng-receipt"
          onClick={onReceipt ? (e) => { e.stopPropagation(); onReceipt(); } : undefined}
        >
          receipt →
        </span>
      </span>
      <span className="eng-rowg-time">{row.timeLabel}</span>
    </div>
  );
}

/**
 * The inline mono log under an expanded running row. Auto-scroll stays
 * pinned to the newest line until the user scrolls up; scrolling back to
 * the bottom re-pins. Content is the real task log + live SSE frames.
 */
function TaskLogTail({ taskId }: { taskId: string }) {
  const { lines, error } = useTaskLogTail(taskId, true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div
      ref={scrollRef}
      className="eng-logtail"
      onScroll={(e) => {
        const el = e.currentTarget;
        pinnedRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
      }}
    >
      {lines.length === 0 && !error && <div className="eng-logtail-line is-dim">waiting for output…</div>}
      {lines.map((l, i) => (
        <div key={`${l.ts}-${i}`} className={`eng-logtail-line${l.level === "error" ? " is-err" : ""}`}>
          <span className="eng-logtail-ts">{tailTimeLabel(l.ts)}</span>
          {l.message}
        </div>
      ))}
      {error && <div className="eng-logtail-line is-dim">{error}</div>}
    </div>
  );
}

export function EngineHome({ session, getAuthHeaders }: Props) {
  const [mode, setMode] = useState<"launcher" | "chat">("launcher");
  const [trayOpen, setTrayOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [receiptFor, setReceiptFor] = useState<{ taskId: string; title: string } | null>(null);
  const [selIdx, setSelIdx] = useState(-1);
  const [booting, setBooting] = useState(shouldBoot);
  const [input, setInput] = useState("");
  const [effort, setEffort] = useState<EffortLevel>(() => storedPref(EFFORT_KEY, ["low", "balanced", "max"], "balanced"));
  const [modelId, setModelId] = useState<string>(() => storedModelId());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const autonomy = useAutonomy();
  const scheduler = useScheduler();
  const triggers = useTriggers();
  const { tasks } = useTasksV2();
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();

  // Live clock, 15s refresh per the brief.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const openChat = () => setMode("chat");
    const newSession = () => setMode("launcher");
    // "g then h" (App-level chord) lands on the launcher without touching
    // the active chat.
    const goHome = () => { setMode("launcher"); setSelIdx(-1); };
    window.addEventListener("vance:open-chat", openChat);
    window.addEventListener("vance:new-session", newSession);
    window.addEventListener("vance:go-home", goHome);
    return () => {
      window.removeEventListener("vance:open-chat", openChat);
      window.removeEventListener("vance:new-session", newSession);
      window.removeEventListener("vance:go-home", goHome);
    };
  }, []);

  // The rail owns the real pause/resume calls; refresh this view's own
  // autonomy snapshot shortly after either fires so the header kill icon
  // flips without waiting out the 30s poll.
  const refreshAutonomy = autonomy.refresh;
  useEffect(() => {
    let tid: number | null = null;
    const onKillEvent = () => {
      if (tid !== null) window.clearTimeout(tid);
      tid = window.setTimeout(() => { void refreshAutonomy(); }, 1_200);
    };
    window.addEventListener("vance:pause-all", onKillEvent);
    window.addEventListener("vance:resume-all", onKillEvent);
    return () => {
      if (tid !== null) window.clearTimeout(tid);
      window.removeEventListener("vance:pause-all", onKillEvent);
      window.removeEventListener("vance:resume-all", onKillEvent);
    };
  }, [refreshAutonomy]);

  const setEffortPersist = useCallback((next: EffortLevel) => {
    setEffort(next);
    try { localStorage.setItem(EFFORT_KEY, next); } catch { /* noop */ }
  }, []);

  const setModelPersist = useCallback((next: string) => {
    setModelId(next);
    try { localStorage.setItem(MODEL_KEY, next); } catch { /* noop */ }
  }, []);

  const send = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    // Phase 6 egg: asking Vance to dance is not a job.
    if (/^vance,?\s+dance[.!]?$/i.test(text)) {
      window.dispatchEvent(new CustomEvent("vance:egg-dance"));
      setInput("");
      return;
    }
    window.dispatchEvent(new CustomEvent("ghost:new-chat", { detail: { prefill: text } }));
    setInput("");
    setMode("chat");
  }, [input]);

  const loopNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const s of scheduler.schedules) names[s.id] = s.name;
    for (const t of triggers.triggers) names[t.id] = t.name;
    return names;
  }, [scheduler.schedules, triggers.triggers]);

  const away = useMemo(
    () => mapAwayRuns(autonomy.nightshift?.runs, loopNames),
    [autonomy.nightshift?.runs, loopNames],
  );

  const approvals = useMemo(() => {
    const base = (pending.approvals ?? []).map((a) => ({ ...a }));
    const fromBridge = (bridge.approvals ?? []).map((a, i) => ({
      id: `bridge-${(a as { id?: string }).id ?? i}`,
      task_id: (a as { task_id?: string }).task_id ?? "",
      kind: (a as { kind?: string }).kind ?? "action",
      payload: (a as { payload?: unknown }).payload ?? null,
      created_at: (a as { created_at?: number }).created_at ?? Math.floor(Date.now() / 1000),
    }));
    return [...base, ...fromBridge];
  }, [pending.approvals, bridge.approvals]);

  const activity = useMemo(
    () => mapActivityRows({ tasks, approvals, nowMs }),
    [tasks, approvals, nowMs],
  );

  // j/k keyboard order mirrors the visual order: overnight, now, today.
  const kbRows = useMemo(() => [
    ...away.rows.map((r) => ({ key: `away-${r.id}`, taskId: r.taskId, title: r.title })),
    ...activity.now.map((r) => ({ key: r.id, taskId: r.taskId as string | null, title: r.title })),
    ...activity.today.map((r) => ({ key: r.id, taskId: r.taskId as string | null, title: r.title })),
  ], [away.rows, activity]);

  // Receipts open in the printed panel right here (brief Phase 5); the
  // full document drawer stays one click away via the panel's footer.
  const openReceiptFor = useCallback((taskId: string | null, title: string) => {
    if (taskId) setReceiptFor({ taskId, title });
    else navigate("tasks");
  }, []);

  const openFullReceipt = useCallback((taskId: string) => {
    requestOpenReceipt(taskId);
    setReceiptFor(null);
    navigate("tasks");
  }, []);

  // Launcher keyboard nav (brief Phase 4): j/k move, Enter opens the
  // receipt, Esc clears. Inert while typing, in chat mode, or under the
  // tray (which owns its own keys).
  useEffect(() => {
    if (mode !== "launcher" || trayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const next = moveIndex(selIdx, e.key === "j" ? 1 : -1, kbRows.length);
        setSelIdx(next);
        if (next >= 0) {
          document.querySelector(`[data-kbrow="${kbRows[next].key}"]`)?.scrollIntoView({ block: "nearest" });
        }
        return;
      }
      if (e.key === "Enter" && selIdx >= 0 && selIdx < kbRows.length) {
        e.preventDefault();
        openReceiptFor(kbRows[selIdx].taskId, kbRows[selIdx].title);
        return;
      }
      if (e.key === "Escape" && selIdx >= 0) setSelIdx(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, trayOpen, kbRows, selIdx, openReceiptFor]);

  // Phase 3 motion state: rows entering since the last render slide in,
  // rows that just moved running -> done get the green wash.
  const prevIdsRef = useRef<Set<string>>(new Set());
  const prevRunningRef = useRef<Set<string>>(new Set());
  const [washIds, setWashIds] = useState<Set<string>>(new Set());
  const enterIds = useMemo(() => {
    const prev = prevIdsRef.current;
    if (prev.size === 0) return new Set<string>();
    const fresh = new Set<string>();
    for (const r of [...activity.now, ...activity.today]) if (!prev.has(r.id)) fresh.add(r.id);
    return fresh;
  }, [activity]);
  useEffect(() => {
    const nowRunning = new Set(activity.now.filter((r) => r.kind === "running").map((r) => r.id));
    const justFinished = activity.today.filter((r) => prevRunningRef.current.has(r.id)).map((r) => r.id);
    if (justFinished.length > 0) {
      setWashIds((prev) => new Set([...prev, ...justFinished]));
      window.setTimeout(() => {
        setWashIds((prev) => {
          const next = new Set(prev);
          for (const id of justFinished) next.delete(id);
          return next;
        });
      }, 950);
    }
    prevRunningRef.current = nowRunning;
    prevIdsRef.current = new Set([...activity.now, ...activity.today].map((r) => r.id));
  }, [activity]);

  const rowClass = (id: string) =>
    `${enterIds.has(id) ? " eng-enter" : ""}${washIds.has(id) ? " eng-donewash" : ""}`;

  const finished = overnightFinished(away, tasks);
  const runningNow = activity.now.filter((r) => r.kind === "running").length;
  const heldTotal = activity.governorCount + away.heldCount;
  const loopsLive = Boolean(triggers.status?.live_enabled || scheduler.status?.live_enabled);
  const budget = autonomy.status?.budget ?? null;

  // Kill switch in the header (v6.1 cluster): disabled honestly when the
  // route is missing, accent only while actually paused (a live state).
  // Long-press is the Phase 6 egg and swallows the real action.
  const killPaused = autonomy.status?.killswitch.paused === true;
  const cluster = clusterModel({
    sandboxActive: false, spend: null,
    killAvailable: autonomy.status?.available === true,
    killPaused,
  });
  const killHoldRef = useRef<number | null>(null);
  const killEggRef = useRef(false);
  const killDown = () => {
    killEggRef.current = false;
    killHoldRef.current = window.setTimeout(() => {
      killEggRef.current = true;
      toast("Vance will remember this.");
    }, 800);
  };
  const killUp = () => {
    if (killHoldRef.current !== null) { window.clearTimeout(killHoldRef.current); killHoldRef.current = null; }
  };
  const killClick = () => {
    if (killEggRef.current) { killEggRef.current = false; return; }
    window.dispatchEvent(new CustomEvent(killPaused ? "vance:resume-all" : "vance:pause-all"));
  };

  const clock = new Date(nowMs);
  const band = greetingWord(clock.getHours());
  const meta = (session.user?.user_metadata ?? {}) as Record<string, unknown>;
  const name = displayName(
    session.user?.email,
    typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : null,
  ) ?? "there";
  const clockText = `${clock.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${String(clock.getHours()).padStart(2, "0")}:${String(clock.getMinutes()).padStart(2, "0")}`;

  const sublineParts: string[] = [];
  if (finished > 0) sublineParts.push(`${finished} overnight ${finished === 1 ? "run" : "runs"} finished`);
  if (runningNow > 0) sublineParts.push(`${runningNow} running now`);
  const subline = band === "Late"
    ? "The agents have it. Go to sleep."
    : sublineParts.join(" · ");

  const hasActivity = away.rows.length > 0 || activity.now.length > 0 || activity.today.length > 0 || heldTotal > 0;

  if (mode === "chat") {
    return (
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, height: 34, padding: "0 10px", borderBottom: "0.5px solid var(--border)", flex: "none" }}>
          <button type="button" className="eng-btn" onClick={() => setMode("launcher")} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <IconChevronLeft size={12} stroke={2} /> Home
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <WorkspaceView session={session} getAuthHeaders={getAuthHeaders} />
        </div>
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>

      <header style={{ display: "flex", alignItems: "center", gap: 10, height: 46, padding: "0 16px", flex: "none", borderBottom: "0.5px solid var(--border)" }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: "var(--ink)" }}>Home</span>
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)" }}>{clockText}</span>
        <span style={{ flex: 1 }} />
        {!loopsLive && (
          <span className="eng-sandbox" title="Sandbox: agents draft and plan only, nothing executes without you.">
            <span className="eng-heldot" />
            Sandbox
          </span>
        )}
        {budget && (
          <span
            title={`July ${formatUsd(budget.month_usd)} of ${formatUsd(budget.cap_usd)}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "default" }}
          >
            <svg viewBox="0 0 18 18" style={{ width: 16, height: 16, transform: "rotate(-90deg)" }} aria-hidden="true">
              <circle cx="9" cy="9" r="7" fill="none" stroke="var(--border-2)" strokeWidth="2.4" />
              {(() => {
                const arc = spendRingDash(budget.month_usd, budget.cap_usd);
                return arc.dash > 0 ? (
                  <circle cx="9" cy="9" r="7" fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" strokeDasharray={`${arc.dash} ${arc.gap}`} />
                ) : null;
              })()}
            </svg>
            <em style={{ fontStyle: "normal", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)" }}>{formatUsd(budget.month_usd)}</em>
          </span>
        )}
        <button
          type="button"
          className={`eng-kill${killPaused ? " is-paused" : ""}`}
          disabled={cluster.killDisabled}
          title={cluster.killTooltip}
          aria-label={cluster.killTooltip}
          onPointerDown={killDown}
          onPointerUp={killUp}
          onPointerLeave={killUp}
          onClick={killClick}
        >
          {killPaused ? <IconPlayerPlay size={13} stroke={2} /> : <IconPlayerPause size={13} stroke={2} />}
        </button>
        <button
          type="button"
          className="eng-ghostbtn"
          onClick={() => { window.dispatchEvent(new CustomEvent("ghost:new-chat")); setMode("launcher"); }}
        >
          New session <kbd className="eng-kbd">N</kbd>
        </button>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        <div style={{ width: "min(640px, 92%)", margin: "0 auto", padding: "26px 0 44px", display: "flex", flexDirection: "column" }}>

          <div className="eng-stagger" style={{ margin: "0 2px 14px" }}>
            <h2 style={{ margin: 0, fontFamily: "var(--font-ui)", fontSize: 25, fontWeight: 500, letterSpacing: "-0.02em", color: "var(--ink)" }}>
              {band}, {name}.
            </h2>
            {subline && (
              <p style={{ margin: "6px 0 0", fontSize: 13, fontWeight: 400, color: "var(--ink-2)" }}>{subline}</p>
            )}
          </div>

          <div className={`eng-composer eng-stagger${input.trim() ? " is-ready" : ""}`} style={{ "--d": "60ms" } as React.CSSProperties}>
            <PlusMenu
              onInsert={(prefix) => {
                setInput((v) => (v ? `${v} ${prefix}` : prefix));
                inputRef.current?.focus();
              }}
              onNavigate={navigate}
            />
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 148)}px`;
              }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder="Give Vance a job."
              aria-label="Give Vance a job"
              style={{ flex: 1, border: 0, outline: 0, background: "transparent", resize: "none", minWidth: 120, maxHeight: 148, font: "400 14px/1.45 var(--font-ui)", color: "var(--ink)", padding: "6px 0", alignSelf: "stretch" }}
            />
            <ModelSelect value={modelId} onChange={setModelPersist} />
            <EffortDial value={effort} onChange={setEffortPersist} />
            <button type="button" className="eng-send" onClick={send} aria-label="Send">
              <IconArrowUp size={14} stroke={2.2} />
            </button>
          </div>
          <div className="eng-hints">
            <button type="button" onClick={send}>↵ send</button>
            <button type="button" onClick={() => { setInput("/"); inputRef.current?.focus(); }}>/ playbooks</button>
            <button type="button" onClick={() => openCommandPalette()}>⌘K everything</button>
          </div>

          <div className="eng-stagger" style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "center", flexWrap: "wrap", "--d": "120ms" } as React.CSSProperties}>
            {CHIPS.map((text) => (
              <button key={text} type="button" className="eng-chiprow" onClick={() => { setInput(text); inputRef.current?.focus(); }}>
                {text}
              </button>
            ))}
          </div>

          <div className="eng-stagger" style={{ marginTop: 20, "--d": "180ms" } as React.CSSProperties}>
            {(away.rows.length > 0 || heldTotal > 0) && (
              <>
                <SectionHeader
                  label="Overnight"
                  count={away.dispatchedCount}
                  action={activity.governorCount > 0 ? {
                    // Decidable holds open the tray; the count is exactly
                    // what the tray lists, so the odometer lands on zero
                    // as the last card leaves.
                    count: activity.governorCount,
                    text: "held by Governor →",
                    live: true,
                    onClick: () => setTrayOpen(true),
                  } : away.heldCount > 0 ? {
                    // Nightshift fires the Governor held back form a ledger,
                    // not approvals; their story lives in Automations.
                    count: away.heldCount,
                    text: "held overnight →",
                    live: true,
                    onClick: () => navigate("automations"),
                  } : undefined}
                />
                {away.rows.map((r, i) => (
                  <div key={r.id} data-kbrow={`away-${r.id}`}
                    className={`eng-rowg${selIdx === i ? " is-kbd" : ""}`} role="button" tabIndex={0}
                    onClick={() => openReceiptFor(r.taskId, r.title)}
                    onKeyDown={(e) => { if (e.key === "Enter") openReceiptFor(r.taskId, r.title); }}>
                    <span className="eng-rowg-ind"><span className="eng-check">✓</span></span>
                    <span className="eng-rowg-name">{r.title}<i className="eng-rowg-tag">unattended</i></span>
                    <span className="eng-rowg-mid"><span className="eng-receipt">receipt →</span></span>
                    <span className="eng-rowg-time">{r.timeLabel}</span>
                  </div>
                ))}
              </>
            )}

            {activity.now.length > 0 && (
              <>
                <SectionHeader label="Now" count={activity.now.length} />
                {activity.now.map((r, i) => (
                  <Fragment key={r.id}>
                    <ActivityRowView
                      row={r}
                      kbKey={r.id}
                      extraClass={`${rowClass(r.id)}${selIdx === away.rows.length + i ? " is-kbd" : ""}`}
                      expanded={expandedId === r.id}
                      onOpen={() => {
                        // A running row expands to its live log; click again
                        // collapses. Everything else opens its receipt.
                        if (r.kind === "running") setExpandedId((cur) => (cur === r.id ? null : r.id));
                        else openReceiptFor(r.taskId, r.title);
                      }}
                      onReceipt={() => openReceiptFor(r.taskId, r.title)}
                    />
                    {r.kind === "running" && expandedId === r.id && <TaskLogTail taskId={r.taskId} />}
                  </Fragment>
                ))}
              </>
            )}

            {activity.today.length > 0 && (
              <>
                <SectionHeader label="Earlier today" count={activity.today.length} />
                {activity.today.map((r, i) => (
                  <ActivityRowView
                    key={r.id}
                    row={r}
                    kbKey={r.id}
                    extraClass={`${rowClass(r.id)}${selIdx === away.rows.length + activity.now.length + i ? " is-kbd" : ""}`}
                    onOpen={() => openReceiptFor(r.taskId, r.title)}
                    onReceipt={() => openReceiptFor(r.taskId, r.title)}
                  />
                ))}
              </>
            )}

            {!hasActivity && (
              <div style={{ textAlign: "center", padding: "64px 0 8px", fontSize: 13, color: "var(--ink-3)" }}>
                Quiet. Suspicious.
                <div style={{ marginTop: 14 }}>
                  <button
                    type="button"
                    className="eng-ghostbtn"
                    onClick={() => {
                      void autonomy.seedFlagship().then((r) => {
                        if (!r) toast("Seeding did not complete. Is the backend reachable?", { type: "error" });
                        else toast(r.created.length > 0 ? `Seeded ${r.created.length} workflows.` : "Flagship workflows already present.");
                      });
                    }}
                  >
                    Seed flagship workflows
                  </button>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>

      <GovernorTray
        open={trayOpen}
        onClose={() => setTrayOpen(false)}
        nowMs={nowMs}
        autonomyItems={pending.approvals}
        autonomyError={pending.error}
        onApprove={(id) => pending.approve(id)}
        onDeny={(id) => pending.skip(id)}
        bridgeItems={bridge.approvals}
        bridgeError={bridge.error}
        onBridgeResolve={(id, approved) => bridge.resolve(id, approved)}
      />

      {receiptFor && (
        <ReceiptPanel
          taskId={receiptFor.taskId}
          title={receiptFor.title}
          onClose={() => setReceiptFor(null)}
          onOpenFull={() => openFullReceipt(receiptFor.taskId)}
        />
      )}

      {booting && <BootSequence onDone={() => setBooting(false)} />}
    </div>
  );
}
