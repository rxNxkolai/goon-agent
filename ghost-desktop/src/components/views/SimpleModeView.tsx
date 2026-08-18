/**
 * SimpleModeView — the accessible Simple-mode launcher.
 *
 * "What Vance can do for you right now" — quick actions wired to REAL backend
 * endpoints, gated by /api/v3/readiness. No fake capabilities: a warn/blocked
 * capability shows an honest "needs setup" hint; every action shows the real
 * result (or honest failure). Premium, restrained — existing design system.
 */

import { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import {
  IconFileText, IconSearch, IconBrain, IconMail, IconCalendarTime, IconWorld,
} from "@tabler/icons-react";
import { ModeSwitch } from "../ui/ModeSwitch";
import { ScrollArea } from "../ui/ScrollArea";
import { useReadiness, type ReadinessStatus } from "../../hooks/useReadiness";
import { useScheduler } from "../../hooks/useScheduler";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { supabase } from "../../supabase";

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (t) h.Authorization = `Bearer ${t}`;
  } catch { /* anon */ }
  return h;
}

async function call(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(`${BACKEND_BASE_URL}${path}`, {
      method, headers: await authHeaders(), signal: ctrl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    clearTimeout(tid);
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    if (!res.ok) return { ok: false, error: `http-${res.status}`, body: json };
    return json;
  } catch (e) {
    clearTimeout(tid);
    // Stable, machine-readable tokens only. friendlyCallError() turns these into
    // calm, human copy, so we never surface a raw platform error string.
    const aborted = e instanceof Error && (e.name === "AbortError" || /abort/i.test(e.message));
    return { ok: false, error: aborted ? "abort" : "fetch-failed" };
  }
}

/**
 * If a call() result represents a failure, return a calm, honest, actionable
 * line for the user. Returns null when the result looks successful so the card's
 * own render() can describe it. Never leaks raw codes like "http-500".
 */
function friendlyCallError(r: unknown): string | null {
  if (typeof r !== "object" || r === null) return null;
  const o = r as { ok?: boolean; error?: string };
  if (o.ok !== false) return null;
  const code = o.error ?? "";
  if (/^http-401$/.test(code)) return "Your session expired. Sign in again to pick this back up.";
  if (/^http-429$/.test(code)) return "Going a bit fast. Give it a moment, then try again.";
  if (/^http-5\d\d$/.test(code)) return "Vance hit a snag on that one. Give it a moment and try again.";
  if (/abort|timeout/i.test(code))
    return "That took longer than expected. The local engine can be slow, try again or add a faster model key in Settings.";
  if (/fetch-failed|failed to fetch/i.test(code))
    return "Vance can't reach its local engine yet. It runs on your machine and may still be starting. Give it a few seconds and retry, or restart Vance.";
  // Already-friendly sentence (we set some of these ourselves): pass it through.
  if (/[A-Z].*[.!?]$/.test(code)) return code;
  return "Vance hit a snag on that one. Give it a moment and try again.";
}

export function SimpleModeView(): ReactElement {
  const { readiness } = useReadiness();
  const items = readiness?.items ?? [];
  const statusOf = (key: string): ReadinessStatus | null =>
    items.find((i) => i.key === key)?.status ?? null;
  const hintOf = (key: string): string =>
    items.find((i) => i.key === key)?.hint ?? "";

  const headline = !readiness
    ? "Loading what Vance can do…"
    : readiness.demoable
      ? `Ready to help · ${readiness.summary.ready} capabilities live · ${readiness.summary.warn} optional`
      : `Some setup needed · ${readiness.core_blocked.length} core item(s) to start`;

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <div style={{ maxWidth: "var(--content-wide)", margin: "0 auto" }}>
        <header style={{ marginBottom: 28 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 8 }}>
            <span className="v-eyebrow">Simple</span>
            <ModeSwitch />
          </div>
          <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 34, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>
            What can Vance do for you?
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "10px 0 0" }}>
            {headline} · Vance always asks before anything risky, and never spends money or sends messages on its own.
          </p>
        </header>

        {readiness && <ReadinessSummary readiness={readiness} />}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <ActionCard
            icon={<IconFileText size={16} stroke={1.5} />}
            title="Summarize" desc="Paste text — get a concise summary (cheap local model when available)."
            status={statusOf("provider_policy")} hint={hintOf("local_eco")}
            placeholder="Paste text to summarize…" multiline
            run={(v) => call("POST", "/api/v3/llm/quick", { intent: "summarize", prompt: v })}
            render={(r) => {
              const o = r as { ok?: boolean; text?: string; provider?: string; routed_local?: boolean; reason?: string };
              if (o.ok && o.text) return `(${o.provider}${o.routed_local ? " · local" : ""}) ${o.text}`;
              return o.reason ?? `Routed to ${o.provider ?? "the cloud model"}. Use chat for longer summaries, or add a model key in Settings for instant ones.`;
            }}
          />
          <ActionCard
            icon={<IconSearch size={16} stroke={1.5} />}
            title="Web search" desc="Search the web through OpenClaw (untrusted results, ads filtered)."
            status={statusOf("web_search")} hint={hintOf("web_search")}
            placeholder="Search the web…"
            run={(v) => call("POST", "/api/v3/search", { query: v })}
            render={(r) => {
              const o = r as { results?: { title?: string }[]; status?: string; ok?: boolean };
              if (o.results?.length) return `${o.results.length} results · ${o.results.slice(0, 3).map((x) => x.title).join(" · ")}`;
              return "No results yet. Web search runs through the OpenClaw gateway, which isn't connected. Add a model key in Settings to turn it on.";
            }}
          />
          <ActionCard
            icon={<IconBrain size={16} stroke={1.5} />}
            title="Remember a preference" desc="Save something for later — staged for your approval, never auto-written."
            status={statusOf("memory")} hint=""
            placeholder="e.g. I prefer concise answers"
            run={(v) => call("POST", "/api/v3/memory/stage", { content: v, kind: "fact" })}
            render={(r) => {
              const o = r as { ok?: boolean; item?: { status?: string } };
              return o.ok ? `Saved (${o.item?.status}). Approve it in Memory Inbox to make it stick.` : "That didn't save. Give it a few seconds and try again.";
            }}
          />
          <ActionCard
            icon={<IconMail size={16} stroke={1.5} />}
            title="Draft an email" desc="Vance writes a draft — never sends. Real send is OAuth-gated."
            status={statusOf("draft_email")} hint=""
            placeholder="What should the email be about?"
            run={(v) => call("POST", "/chat", { message: `Draft an email about ${v}. Do not send it.`, request_id: `simple-${Date.now()}` })}
            render={(r) => {
              const o = r as { activity?: { message?: string }[] };
              return o.activity?.[0]?.message ? `${o.activity[0].message}. Your draft will appear in Tasks (nothing is sent).` : "Draft started. It will appear in Tasks (nothing is sent).";
            }}
          />
          <ActionCard
            icon={<IconCalendarTime size={16} stroke={1.5} />}
            title="Schedule a digest (dry-run)" desc="Preview a daily digest — executes nothing, shows what would run."
            status={statusOf("scheduler")} hint=""
            placeholder="What should the digest summarize?"
            run={async (v) => {
              const created = (await call("POST", "/api/v3/schedule", { name: "Simple digest", prompt: v || "summarize today", every: "daily" })) as { id?: string; schedule?: { id?: string } };
              const id = created.id ?? created.schedule?.id;
              if (!id) return { ok: false, error: "Couldn't set up the digest preview. Give it a moment and try again." };
              const plan = await call("POST", `/api/v3/schedule/${id}/dry_run`);
              await call("DELETE", `/api/v3/schedule/${id}`);
              return plan;
            }}
            render={(r) => {
              const o = r as { ok?: boolean; error?: string; executed?: boolean; approval_required?: boolean; plan?: unknown };
              if (o.ok === false) return o.error ?? "Couldn't preview the digest. Give it a moment and try again.";
              return `Preview only, nothing ran. Would execute: ${o.executed ? "yes" : "no"} · needs your approval: ${o.approval_required ? "yes" : "no"}.`;
            }}
          />
          <ActionCard
            icon={<IconWorld size={16} stroke={1.5} />}
            title="Browser task" desc="Open an allow-listed site — every action needs your approval first."
            status={statusOf("browser_mcp")} hint={hintOf("browser_mcp")}
            placeholder="https://en.wikipedia.org/wiki/Main_Page"
            run={(v) => call("POST", "/api/v3/browser/run", { goal: "open the page", url: v, action: "navigate" })}
            render={(r) => {
              type Br = { status?: string; reason?: string; approval_id?: string };
              const o = r as { result?: Br } & Br;
              const res: Br = o.result ?? o;
              if (res?.approval_id) return `Waiting on your approval. Open Approvals to let this proceed.`;
              return `Status: ${res?.status ?? "unknown"}${res?.reason ? ` · ${res.reason}` : ""}`;
            }}
          />
        </div>

        <OrchestratorSection />
        <ScheduledJobsSection />
        <SkillsSection />
        <RecentWorkSection />
        <ProfileSection />
      </div>
    </ScrollArea>
  );
}

/* ── plan a multi-step task (orchestrator preview) ───────────────────────── */

interface PreviewSubtask {
  id: string;
  title: string;
  intent: string;
  kind: string;
  would_pause: boolean;
  pause_reason?: string;
  risk_level: string;
}
interface OrchestratorPreview {
  ok?: boolean;
  preview?: boolean;
  execution_enabled?: boolean;
  subtask_count?: number;
  subtasks?: PreviewSubtask[];
  approval_stops?: string[];
  note?: string;
}

function OrchestratorSection(): ReactElement {
  const [request, setRequest] = useState("");
  const [plan, setPlan] = useState<OrchestratorPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const preview = async () => {
    const q = request.trim();
    if (!q) return;
    setBusy(true);
    const r = await call("POST", "/api/v3/orchestrator/preview", { request: q }) as OrchestratorPreview;
    setPlan(r);
    setBusy(false);
  };

  return (
    <section style={{ marginTop: 28, padding: "16px 16px 16px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10 }}>
      <div className="v-section-label" style={{ marginBottom: 4 }}>
        Plan a multi-step task
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "0 0 10px" }}>
        Describe a goal — Vance breaks it into steps. This is a preview only: nothing runs, and any real-world step stays behind your approval.
      </p>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input
          value={request} onChange={(e) => setRequest(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void preview(); }}
          placeholder="e.g. research the best CRM and outline a rollout plan"
          aria-label="Describe a multi-step task"
          style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)", color: "var(--ink)", fontFamily: "var(--font-ui)", fontSize: 13 }}
        />
        <button onClick={() => void preview()} disabled={busy} aria-busy={busy}
          style={{ padding: "8px 16px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)", color: "var(--ink)", fontFamily: "var(--font-ui)", fontSize: 13, cursor: busy ? "default" : "pointer" }}>
          {busy ? "…" : "Preview plan"}
        </button>
      </div>
      {plan && (plan.subtasks?.length ? (
        <div>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {plan.subtasks.map((s, i) => (
              <li key={s.id} style={{ ...recallRow, display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 1, minWidth: 16 }}>{i + 1}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>{s.title}</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", border: "0.5px solid var(--border-2)", borderRadius: 4, padding: "1px 5px" }}>{s.kind}</span>
                    {s.would_pause && (
                      <span className="v-approval-badge" style={{ fontSize: 9 }}>
                        <span aria-hidden className="v-approval-dot" style={{ width: 5, height: 5 }} />
                        Needs approval
                      </span>
                    )}
                  </div>
                  {s.would_pause && s.pause_reason && (
                    <div style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", marginTop: 3 }}>{s.pause_reason}</div>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)", margin: "10px 0 0" }}>{plan.note}</p>
        </div>
      ) : (
        <Empty text="Could not build a plan for that — try describing the goal differently." />
      ))}
    </section>
  );
}

/* ── scheduled jobs (sandboxed live scheduler management) ────────────────── */

function ScheduledJobsSection(): ReactElement {
  const { schedules, status, pause, runNow, remove } = useScheduler();
  const [msg, setMsg] = useState<string | null>(null);
  if (schedules.length === 0) return <></>;   // nothing to manage yet
  return (
    <section style={{ marginTop: 28, padding: "16px 16px 16px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span className="v-section-label">Scheduled jobs</span>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>{schedules.length}</span>
        </div>
        <span className="v-eyebrow">
          {status?.executor_running ? "live · sandboxed" : "preview only"}
        </span>
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "4px 0 10px" }}>
        Jobs can never pay, send, or act on their own — payments are blocked and any real-world step waits for your approval.
      </p>
      {msg && <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)", marginBottom: 8 }}>{msg}</div>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
        {schedules.map((s) => (
          <li key={s.id} style={{ ...recallRow, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 220px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>{s.name}</span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: s.state === "paused" ? "var(--ink-3)" : "var(--ink-2)", border: "0.5px solid var(--border-2)", borderRadius: 4, padding: "1px 5px" }}>{s.state}</span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" }}>{s.every}</span>
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 3 }}>
                {s.run_count > 0 ? `last: ${s.last_run_status || "—"} · ${s.run_count} run(s)` : "not run yet"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <SmallBtn onClick={() => void pause(s.id, s.state !== "paused")}>{s.state === "paused" ? "Resume" : "Pause"}</SmallBtn>
              <SmallBtn onClick={async () => {
                const r = await runNow(s.id);
                setMsg(r ? `Ran now (sandboxed): ${r.status} · executed=${String(r.executed)}` : "Run failed");
              }}>Run now</SmallBtn>
              <SmallBtn onClick={() => void remove(s.id)}>Delete</SmallBtn>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SmallBtn({ children, onClick }: { children: ReactElement | string; onClick: () => void }): ReactElement {
  return (
    <button onClick={onClick} style={{ background: "transparent", color: "var(--ink-2)", border: "0.5px solid var(--border-2)", borderRadius: 6, padding: "4px 10px", fontSize: 12, fontFamily: "var(--font-ui)", cursor: "pointer" }}>
      {children}
    </button>
  );
}

/* ── skills Vance knows (SKILL.md procedural layer, mode-aware) ───────────── */

interface SkillRow {
  id: string;
  name: string;
  description: string;
  risk: string;
  what_it_can_do?: string[];
}

function SkillsSection(): ReactElement {
  const [skills, setSkills] = useState<SkillRow[] | null>(null);
  useEffect(() => {
    (async () => {
      // mode is resolved server-side from the active VanceMode; Simple mode
      // returns friendly summaries only (machinery hidden).
      const r = await call("GET", "/api/v3/skill-layer/list") as { skills?: SkillRow[] };
      setSkills(r.skills ?? []);
    })();
  }, []);
  if (skills === null) return <></>;
  return (
    <section style={{ marginTop: 28, padding: "16px 16px 16px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10 }}>
      <div className="v-section-label" style={{ marginBottom: 4 }}>
        Skills Vance knows
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "0 0 10px" }}>
        Ready-made, safe procedures. Vance follows the normal approval steps when it runs them.
      </p>
      {skills.length === 0 ? (
        <Empty text="No skills installed yet." />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {skills.map((s) => (
            <div key={s.id} style={recallRow}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{s.name}</span>
                {s.risk === "blocked" && <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--error)", border: "0.5px solid var(--error)", borderRadius: 4, padding: "1px 5px" }}>BLOCKED</span>}
              </div>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", marginTop: 3 }}>{s.description}</div>
              {s.what_it_can_do && s.what_it_can_do.length > 0 && (
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 5 }}>
                  {s.what_it_can_do.slice(0, 3).join(" · ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── recent work / session recall (Hermes session_search) ────────────────── */

interface SessionRow {
  session_id: string;
  title?: string;
  first_user?: string;
  last_preview?: string;
  message_count?: number;
}
interface DiscoveryHit {
  session_id: string;
  title?: string;
  window?: { id: string; role: string; content: string }[];
  message_count?: number;
}

function RecentWorkSection(): ReactElement {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<SessionRow[] | null>(null);
  const [hits, setHits] = useState<DiscoveryHit[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const r = await call("GET", "/api/v3/memory/sessions/search?mode=browse&limit=6") as { results?: SessionRow[] };
      setRecent(r.results ?? []);
    })();
  }, []);

  const search = async () => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    setBusy(true);
    const r = await call("GET", `/api/v3/memory/sessions/search?mode=discovery&q=${encodeURIComponent(q)}&limit=6`) as { results?: DiscoveryHit[] };
    setHits(r.results ?? []);
    setBusy(false);
  };

  const rows: SessionRow[] = recent ?? [];
  return (
    <section style={{ marginTop: 28, padding: "16px 16px 16px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10 }}>
      <div className="v-section-label" style={{ marginBottom: 4 }}>
        Find past work
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "0 0 10px" }}>
        Search what you and Vance worked on before. Searches your own words only — no AI, instant, fully local.
      </p>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input
          value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void search(); }}
          placeholder="Search past sessions…" aria-label="Search past sessions"
          style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)", color: "var(--ink)", fontFamily: "var(--font-ui)", fontSize: 13 }}
        />
        <button onClick={() => void search()} disabled={busy} aria-busy={busy}
          style={{ padding: "8px 16px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)", color: "var(--ink)", fontFamily: "var(--font-ui)", fontSize: 13, cursor: busy ? "default" : "pointer" }}>
          {busy ? "…" : "Search"}
        </button>
      </div>
      {hits !== null ? (
        hits.length === 0
          ? <Empty text={`No past sessions match "${query}".`} />
          : <div style={{ display: "grid", gap: 8 }}>
              {hits.map((h) => (
                <div key={h.session_id} style={recallRow}>
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{h.title || h.session_id}</div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 3 }}>
                    {(h.window ?? []).slice(0, 2).map((m) => `${m.role}: ${m.content}`).join("  ·  ").slice(0, 180)}
                  </div>
                </div>
              ))}
            </div>
      ) : rows.length === 0 ? (
        <Empty text="No past work yet — run a task and it will appear here." />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {rows.map((s) => (
            <div key={s.session_id} style={recallRow}>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>{s.title || s.first_user || s.session_id}</div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 3 }}>
                {s.message_count ?? 0} message(s){s.last_preview ? ` · ${s.last_preview.slice(0, 120)}` : ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const recallRow: CSSProperties = {
  padding: "10px 12px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)",
};

function Empty({ text }: { text: string }): ReactElement {
  return <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", padding: "8px 2px" }}>{text}</div>;
}

/* ── personalize (USER.md + PERSONA.md) ──────────────────────────────────── */

function ProfileSection(): ReactElement {
  const [user, setUser] = useState("");
  const [persona, setPersona] = useState("");
  // Last-saved snapshot, for Revert + dirty detection.
  const [savedUser, setSavedUser] = useState("");
  const [savedPersona, setSavedPersona] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const load = async () => {
    const r = await call("GET", "/api/v3/profile") as { user_md?: string; persona_md?: string };
    const u = r.user_md ?? "", p = r.persona_md ?? "";
    setUser(u); setPersona(p); setSavedUser(u); setSavedPersona(p); setLoaded(true);
  };
  useEffect(() => { void load(); }, []);
  const dirty = loaded && (user !== savedUser || persona !== savedPersona);
  const save = async () => {
    setSaved(null);
    const r = await call("PUT", "/api/v3/profile", { user_md: user, persona_md: persona }) as { ok?: boolean };
    if (r.ok) { setSavedUser(user); setSavedPersona(persona); }
    setSaved(r.ok ? "Saved" : "Save failed");
  };
  const revert = () => { setUser(savedUser); setPersona(savedPersona); setSaved("Reverted"); };
  const ta: CSSProperties = {
    width: "100%", minHeight: 120, marginTop: 8, padding: "10px 12px", borderRadius: 8,
    border: "0.5px solid var(--border-2)", background: "var(--bg-2)", color: "var(--ink)",
    fontFamily: "var(--font-mono)", fontSize: 12, resize: "vertical", boxSizing: "border-box",
  };
  const counter: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" };
  return (
    <section style={{ marginTop: 28, padding: "16px 16px 16px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10 }}>
      <div className="v-section-label" style={{ marginBottom: 4 }}>
        Personalize Vance
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "0 0 4px" }}>
        Vance reads these to work the way you do — your context, your voice, your preferences.
      </p>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <span aria-hidden style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--success, #3a7)" }} />
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" }}>
          Stored locally on this machine · never uploaded · gitignored
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <label style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" }}>USER.md — about you</label>
            <span style={counter}>{user.length}/4000</span>
          </div>
          <textarea aria-label="User profile" maxLength={4000} style={ta} value={user} onChange={(e) => setUser(e.target.value)} disabled={!loaded} />
        </div>
        <div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <label style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" }}>PERSONA.md — how Vance behaves</label>
            <span style={counter}>{persona.length}/4000</span>
          </div>
          <textarea aria-label="Vance persona" maxLength={4000} style={ta} value={persona} onChange={(e) => setPersona(e.target.value)} disabled={!loaded} />
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
        <button onClick={() => void save()} disabled={!loaded || !dirty} style={{ height: 30, padding: "0 14px", borderRadius: 7, background: dirty ? "var(--ink)" : "var(--bg-2)", color: dirty ? "var(--surface)" : "var(--ink-3)", border: "0.5px solid var(--border-2)", fontSize: 13, fontFamily: "var(--font-ui)", cursor: dirty ? "pointer" : "default" }}>
          Save
        </button>
        <button onClick={revert} disabled={!dirty} style={{ height: 30, padding: "0 12px", borderRadius: 7, background: "transparent", color: dirty ? "var(--ink-2)" : "var(--ink-3)", border: "0.5px solid var(--border-2)", fontSize: 13, fontFamily: "var(--font-ui)", cursor: dirty ? "pointer" : "default" }}>
          Revert
        </button>
        {saved && <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)" }}>{saved}</span>}
      </div>
    </section>
  );
}

/* ── readiness summary: what works now vs what needs setup ───────────────── */

function ReadinessSummary({ readiness }: { readiness: NonNullable<ReturnType<typeof useReadiness>["readiness"]> }): ReactElement {
  const ready = readiness.items.filter((i) => i.status === "ready");
  const needs = readiness.items.filter((i) => i.status !== "ready");
  const col: CSSProperties = {
    background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: 10,
    padding: "14px 16px",
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
      <section style={col} aria-label="What Vance can do now">
        <div className="v-section-label" style={{ marginBottom: 8 }}>
          What Vance can do now
        </div>
        {ready.length === 0 ? <span style={{ color: "var(--ink-3)", fontSize: 12 }}>—</span> :
          ready.map((i) => (
            <div key={i.key} style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", padding: "2px 0" }}>· {i.label}</div>
          ))}
      </section>
      <section style={col} aria-label="What needs setup">
        <div className="v-section-label" style={{ marginBottom: 8 }}>
          What needs setup
        </div>
        {needs.length === 0 ? <span style={{ color: "var(--ink-3)", fontSize: 12 }}>Nothing — you're all set.</span> :
          needs.map((i) => (
            <div key={i.key} style={{ padding: "3px 0" }}>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: i.status === "blocked" ? "var(--ink)" : "var(--ink-2)" }}>
                {i.status === "blocked" ? "● " : "○ "}{i.label}
              </div>
              {i.hint && <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginLeft: 14 }}>{i.hint}</div>}
            </div>
          ))}
      </section>
    </div>
  );
}

/* ── action card ─────────────────────────────────────────────────────────── */

function ActionCard({
  icon, title, desc, status, hint, placeholder, multiline, run, render,
}: {
  icon: ReactElement; title: string; desc: string;
  status: ReadinessStatus | null; hint: string;
  placeholder: string; multiline?: boolean;
  run: (value: string) => Promise<unknown>;
  render: (result: unknown) => string;
}): ReactElement {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const needsSetup = status === "warn" || status === "blocked";
  const [hover, setHover] = useState(false);
  const canRun = !busy && Boolean(value.trim());

  const card: CSSProperties = {
    background: "var(--surface)", border: "0.5px solid " + (hover ? "var(--border-2)" : "var(--border)"),
    borderRadius: 10, padding: "16px 16px 14px", display: "flex", flexDirection: "column",
    transform: hover ? "translateY(-2px)" : "translateY(0)",
    boxShadow: hover ? "var(--shadow-pop)" : "none",
    transition: "transform var(--dur-1) var(--ease), box-shadow var(--dur-2) var(--ease), border-color var(--dur-1) var(--ease)",
  };
  const field: CSSProperties = {
    width: "100%", marginTop: 10, padding: "8px 10px", borderRadius: 7,
    border: "0.5px solid var(--border-2)", background: "var(--bg-2)",
    color: "var(--ink)", fontFamily: "var(--font-ui)", fontSize: 13, resize: "vertical",
    boxSizing: "border-box",
  };

  async function go() {
    setBusy(true); setResult(null);
    try {
      const r = await run(value.trim());
      const friendly = friendlyCallError(r);
      setResult(friendly ?? render(r));
    } catch (e) {
      const isAbort = e instanceof Error && (e.name === "AbortError" || /abort/i.test(e.message));
      setResult(
        isAbort
          ? "That took longer than expected. The local engine can be slow, give it a moment and try again."
          : "Vance can't reach its local engine yet. It runs on your machine and may still be starting. Give it a few seconds and retry, or restart Vance.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={card} aria-label={title} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, color: "var(--ink)" }}>
          <span
            aria-hidden
            style={{
              width: 28, height: 28, flexShrink: 0, borderRadius: 8,
              display: "inline-flex", alignItems: "center", justifyContent: "center",
              background: hover ? "var(--surface)" : "var(--bg-3)",
              border: "0.5px solid var(--border)",
              color: hover ? "var(--ink)" : "var(--ink-2)",
              boxShadow: "inset 0 1px 0 var(--glass-hi)",
              transition: "background var(--dur-2) var(--ease-soft), color var(--dur-2) var(--ease-soft)",
            }}
          >
            {icon}
          </span>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 18, letterSpacing: "-0.005em", color: "var(--ink)" }}>{title}</span>
        </div>
        {needsSetup && (
          <span className="v-eyebrow" title={hint} style={{ fontSize: 9, color: "var(--ink-3)", border: "0.5px solid var(--border-2)", borderRadius: 4, padding: "2px 6px" }}>
            Setup
          </span>
        )}
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "6px 0 0", lineHeight: 1.4 }}>{desc}</p>

      {multiline
        ? <textarea aria-label={`${title} input`} style={{ ...field, minHeight: 56 }} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
        : <input aria-label={`${title} input`} style={field} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} />}

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
        <button
          className={canRun ? "v-btn-primary v-focus" : "v-focus"} onClick={() => void go()} disabled={busy || !value.trim()}
          aria-label={`Run ${title}`} aria-busy={busy}
          style={{
            height: 30, display: "inline-flex", alignItems: "center", gap: 7, padding: "0 14px", borderRadius: 7,
            cursor: canRun ? "pointer" : "default",
            background: canRun ? undefined : "transparent",
            color: canRun ? undefined : "var(--ink-3)",
            border: canRun ? "none" : "0.5px solid var(--border-2)",
            fontSize: 13, fontFamily: "var(--font-ui)", fontWeight: 500,
          }}
        >
          {busy && <span aria-hidden className="v-breath" style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor" }} />}
          {busy ? "Working…" : "Run"}
        </button>
        {needsSetup && hint && <span style={{ fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)" }}>{hint}</span>}
      </div>

      {result && (
        <div style={{ marginTop: 10, padding: "8px 10px", borderRadius: 7, background: "var(--bg-2)", border: "0.5px solid var(--border)", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)", maxHeight: 160, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {result}
        </div>
      )}
    </section>
  );
}
