/**
 * TaskDetailDrawer — the full receipt, as a slide-over document.
 *
 * Clicking a task row in Work opens this drawer (.v-drawer + .v-scrim). It shows
 * the same honest receipt the inline panel used to: a verdict band, a mono
 * tabular cost ledger, approvals (incl. deny-feedback notes), privacy routing,
 * the draft (never sent), and a premium timeline rail — built from the real
 * useTaskReceipt + useTaskTimeline hooks. No fabricated data; thin receipts
 * render gracefully.
 *
 * QoL: Escape closes; focus is trapped to the panel on open and restored on
 * close; a "Copy receipt" ghost button copies a plain-text summary; a "Run
 * again" primary appears ONLY when a real re-run path exists (failed task +
 * retry handler) — never a fake action.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useTaskReceipt, type EmailDraft, type ReceiptPrivacy, type TaskReceipt } from "../../hooks/useTaskReceipt";
import { useTaskTimeline } from "../../hooks/useTaskTimeline";
import { useVanceMode } from "../../hooks/useVanceMode";
import { type TaskV2, type TaskState } from "../../hooks/useTasksV2";
import { toast } from "../../lib/uiEvents";
import { IconX, IconRefresh, IconCopy } from "@tabler/icons-react";

const VERDICT_WORD: Record<string, { title: string; tone: "good" | "neutral" }> = {
  verified_success: { title: "Verified — Vance confirmed this worked.", tone: "good" },
  verified_no_success: { title: "Vance did not claim success.", tone: "neutral" },
  insufficient_evidence: { title: "Not enough evidence to claim success.", tone: "neutral" },
  payment_blocked: { title: "Blocked — Vance has no payment path.", tone: "neutral" },
};

// Cost / token surface — estimated, mono tabular. Read defensively from the open
// receipt schema (TaskReceipt is index-typed) so we never crash on a thin receipt.
interface TokensAndCost { calls?: number; total_tokens_estimated?: number; estimated_cost_usd?: number; estimated?: boolean }
interface ApprovalSummary {
  requested?: number; granted?: number; denied?: number; pending?: number;
  feedback?: { action_type?: string | null; decision?: string | null; note?: string }[];
}

export interface TaskDetailDrawerProps {
  task: TaskV2;
  /** Re-run handler — passed only when a safe re-run path exists (failed task). */
  onRunAgain?: () => void;
  onClose: () => void;
}

export function TaskDetailDrawer({ task, onRunAgain, onClose }: TaskDetailDrawerProps) {
  const { receipt, loading, error } = useTaskReceipt(task.id, true);
  const { showDetail } = useVanceMode();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Escape closes; focus moves into the panel on open and is restored on close.
  useEffect(() => {
    restoreFocusRef.current = (document.activeElement as HTMLElement) ?? null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key === "Tab") trapFocus(e, panelRef.current);
    };
    window.addEventListener("keydown", onKey, true);
    // Move focus into the drawer (the close button) once mounted.
    const t = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>("[data-autofocus]");
      first?.focus();
    }, 0);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.clearTimeout(t);
      restoreFocusRef.current?.focus?.();
    };
  }, [onClose]);

  const ev = (receipt?.evidence ?? {}) as { verdict?: string; supports_success_claim?: boolean };
  const exec = receipt?.execution ?? {};
  const actions = (receipt?.actions ?? {}) as { tools_used?: string[] };
  const tc = (receipt as (TaskReceipt & { tokens_and_cost?: TokensAndCost }) | null)?.tokens_and_cost ?? {};
  const appr = (receipt as (TaskReceipt & { approvals?: ApprovalSummary }) | null)?.approvals ?? {};
  const verdict = ev.verdict ? VERDICT_WORD[ev.verdict] : undefined;
  const isBrowser = exec.browser_status != null || (receipt?.status_reason ?? "").includes("browser");
  const reason = receipt?.status_reason ?? "";
  const approvalRelated = reason.includes("approval") || receipt?.final_status === "waiting_approval"
    || (appr.requested ?? 0) > 0;
  const completed = task.state === "completed" && (verdict?.tone === "good" || ev.supports_success_claim === true);

  const handleCopy = () => {
    const text = buildReceiptText(task, receipt, { tc, appr, ev, completed, verdict });
    void copyToClipboard(text);
  };

  return (
    <>
      <TaskDetailStyles />
      <div className="v-scrim" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        className="v-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Receipt: ${task.title}`}
      >
        {/* Sticky header — title, status, close. */}
        <header className="v-tdd-head">
          <div style={{ minWidth: 0 }}>
            <div className="v-section-label" style={{ marginBottom: 7 }}>Receipt</div>
            <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em", lineHeight: 1.25 }}>
              {task.title}
            </h2>
            <div style={{ fontSize: 10.5, color: "var(--ink-3)", marginTop: 6, fontFamily: "var(--font-mono)", letterSpacing: "0.02em" }}>
              {new Date(task.updated_at || task.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
            </div>
          </div>
          <button
            data-autofocus
            className="v-icon-btn lg v-focus v-tip"
            data-tip="Close (Esc)"
            aria-label="Close receipt"
            onClick={onClose}
          >
            <span className="v-icon-glyph"><IconX size={17} stroke={1.6} /></span>
          </button>
        </header>

        <div className="v-tdd-body">
          {loading ? (
            <ReceiptSkeleton />
          ) : !receipt ? (
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-3)", lineHeight: 1.6, padding: "10px 0" }}>
              {error ? "Couldn't load the receipt just now. Vance may still be starting, give it a few seconds and reopen this task." : "No receipt for this task."}
            </div>
          ) : (
            <>
              {/* Verdict band — the headline of the receipt */}
              <VerdictBand completed={completed} verdict={verdict} rawVerdict={ev.verdict} fallbackStatus={receipt.final_status} />

              {/* What Vance did */}
              <div style={{ marginTop: 18 }}>
                <ReceiptLabel>What Vance did</ReceiptLabel>
                <p style={{ fontFamily: "var(--font-ui)", fontSize: 14.5, color: "var(--ink)", lineHeight: 1.6, margin: "8px 0 0" }}>
                  {receipt.result_summary ? String(receipt.result_summary) : (receipt.error_message ? String(receipt.error_message) : "No summary recorded.")}
                </p>
              </div>

              {/* Tags row — the proof signals */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
                {approvalRelated && <Chip tone="approval">Approval-gated</Chip>}
                {isBrowser && <Chip tone={exec.executed ? "good" : "neutral"}>{exec.executed ? "Browser action executed" : "Browser action not executed"}</Chip>}
                {!verdict && ev.verdict && <Chip tone="neutral">{ev.verdict}</Chip>}
                <Chip tone="neutral">{String(receipt.final_status ?? "—")}</Chip>
              </div>

              {/* Real usage (provider-reported) — billing-grade, distinct
                  from the estimate. Only when the gateway reported it. */}
              <RealUsageBand usage={receipt.usage_real} />

              {/* Cost ledger — estimated, mono tabular */}
              <CostLedger tc={tc} actions={actions} />

              {/* Step journal (Blackbox) — governor / nightshift / retry / usage */}
              <StepsReceipt steps={receipt.steps} />

              {/* Approvals — counts + the deny-feedback notes */}
              <ApprovalsReceipt appr={appr} />

              {/* Privacy-aware routing reflection (when classified above "normal") */}
              <PrivacyReceipt privacy={receipt.privacy} showDetail={showDetail} />

              {/* Draft (never sent) */}
              {receipt.draft && <DraftView draft={receipt.draft} />}

              {/* Timeline rail */}
              <TaskTimeline taskId={task.id} />

              {/* Technical detail — Dev / Your-Own only */}
              {showDetail && (
                <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)", fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-3)" }}>
                  {ev.verdict && <Line k="verdict" v={`${ev.verdict} · success_claim=${String(ev.supports_success_claim ?? "—")}`} />}
                  {reason && <Line k="status_reason" v={reason} />}
                  {isBrowser && <Line k="browser" v={`executed=${String(exec.executed ?? "—")} · ${exec.browser_status ?? "—"}`} />}
                  {actions.tools_used?.length ? <Line k="tools" v={actions.tools_used.join(", ")} /> : null}
                  <Line k="receipt" v={`/api/v3/tasks/${task.id}/receipt`} />
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky footer — receipt actions. Copy is always safe; Run again only
            when a real re-run path was passed in. */}
        <footer className="v-tdd-foot">
          <button className="v-btn v-btn--ghost v-focus" onClick={handleCopy} disabled={!receipt}>
            Copy receipt
            <span className="v-btn-icon"><IconCopy size={14} stroke={1.7} /></span>
          </button>
          {onRunAgain && (
            <button className="v-btn v-btn--primary v-focus" onClick={() => { onRunAgain(); onClose(); }}>
              Run again
              <span className="v-btn-icon"><IconRefresh size={14} stroke={1.8} /></span>
            </button>
          )}
        </footer>
      </div>
    </>
  );
}

/* ── focus trap ──────────────────────────────────────────────────────────── */
function trapFocus(e: KeyboardEvent, root: HTMLElement | null) {
  if (!root) return;
  const focusables = root.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
  );
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* ── plain-text receipt summary (for clipboard) ──────────────────────────── */
function buildReceiptText(
  task: TaskV2,
  receipt: TaskReceipt | null,
  ctx: {
    tc: TokensAndCost;
    appr: ApprovalSummary;
    ev: { verdict?: string; supports_success_claim?: boolean };
    completed: boolean;
    verdict?: { title: string; tone: "good" | "neutral" };
  },
): string {
  const lines: string[] = [];
  lines.push(`Vance receipt — ${task.title}`);
  lines.push(new Date(task.updated_at || task.created_at).toLocaleString("en-US"));
  lines.push("");
  const verdictLine = ctx.completed
    ? (ctx.verdict?.title ?? "Verified — Vance confirmed this worked.")
    : (ctx.verdict?.title ?? (ctx.ev.verdict ? ctx.ev.verdict.replace(/_/g, " ") : String(receipt?.final_status ?? "Outcome recorded")));
  lines.push(`Verdict: ${verdictLine}`);
  const summary = receipt?.result_summary ?? receipt?.error_message;
  if (summary) { lines.push(""); lines.push(`What Vance did: ${String(summary)}`); }

  const calls = ctx.tc.calls ?? 0;
  const tokens = ctx.tc.total_tokens_estimated ?? 0;
  const cost = ctx.tc.estimated_cost_usd ?? 0;
  if (calls || tokens || cost) {
    lines.push("");
    const costText = cost > 0 ? `$${cost.toFixed(cost < 0.01 ? 4 : 2)}` : "$0.00";
    lines.push(`Cost (estimated): ${costText} · ${tokens.toLocaleString("en-US")} tokens · ${calls} ${calls === 1 ? "call" : "calls"}`);
  }

  const requested = ctx.appr.requested ?? 0;
  const feedback = ctx.appr.feedback ?? [];
  if (requested || feedback.length) {
    lines.push("");
    lines.push(`Approvals: ${ctx.appr.granted ?? 0} approved · ${ctx.appr.denied ?? 0} denied · ${ctx.appr.pending ?? 0} pending`);
    for (const f of feedback) {
      const label = f.decision === "deny" ? "Denied" : f.decision === "approve" ? "Approved with note" : "Note";
      lines.push(`  - ${label}${f.action_type ? ` (${f.action_type.replace(/_/g, " ")})` : ""}: "${f.note ?? ""}"`);
    }
  }
  if (receipt) { lines.push(""); lines.push(`Receipt: /api/v3/tasks/${task.id}/receipt`); }
  return lines.join("\n");
}

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast("Receipt copied", { type: "success" });
  } catch {
    // Fallback for restricted clipboard contexts.
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      toast("Receipt copied", { type: "success" });
    } catch {
      toast("Couldn't copy receipt", { type: "error" });
    }
  }
}

/* ── component-local interaction layer (scoped; index.css is locked) ─────── */
function TaskDetailStyles() {
  return (
    <style>{`
      .v-tdd-head {
        position: sticky; top: 0; z-index: 2;
        display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;
        padding: 22px 24px 16px;
        background: var(--surface);
        border-bottom: 0.5px solid var(--border);
      }
      .v-tdd-body { padding: 20px 24px 24px; }
      .v-tdd-foot {
        position: sticky; bottom: 0; z-index: 2;
        display: flex; gap: 10px; justify-content: flex-end;
        padding: 14px 24px;
        background: color-mix(in srgb, var(--surface) 92%, transparent);
        backdrop-filter: blur(8px);
        border-top: 0.5px solid var(--border);
      }
      .v-tdd-skel-bar { background: var(--bg-2); border-radius: 6px; }
    `}</style>
  );
}

/* ── verdict band ──────────────────────────────────────────────────────────*/
function VerdictBand({ completed, verdict, rawVerdict, fallbackStatus }: {
  completed: boolean; verdict?: { title: string; tone: "good" | "neutral" }; rawVerdict?: string; fallbackStatus?: string;
}) {
  if (completed) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
        <span className="v-success-badge"><CheckGlyph />Verified</span>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 20, color: "var(--ink)", letterSpacing: "-0.01em", lineHeight: 1.2 }}>
          {verdict?.title ?? "Vance confirmed this worked."}
        </span>
      </div>
    );
  }
  const title = verdict?.title ?? (rawVerdict ? rawVerdict.replace(/_/g, " ") : (fallbackStatus ? String(fallbackStatus) : "Outcome recorded"));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--ink-3)", flexShrink: 0 }} />
      <span style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 20, color: "var(--ink)", letterSpacing: "-0.01em", lineHeight: 1.2 }}>
        {title}
      </span>
    </div>
  );
}

/* ── cost ledger ───────────────────────────────────────────────────────────*/
function CostLedger({ tc, actions }: { tc: TokensAndCost; actions: { tools_used?: string[] } }) {
  const calls = tc.calls ?? 0;
  const tokens = tc.total_tokens_estimated ?? 0;
  const cost = tc.estimated_cost_usd ?? 0;
  const tools = actions.tools_used?.length ?? 0;
  if (!calls && !tokens && !cost && !tools) return null;
  const costText = cost > 0 ? `$${cost.toFixed(cost < 0.01 ? 4 : 2)}` : "$0.00";
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <ReceiptLabel>Cost <span style={{ textTransform: "none", letterSpacing: 0, color: "var(--ink-4)" }}>· estimated</span></ReceiptLabel>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 28, marginTop: 12 }}>
        <Metric value={costText} unit="USD" label="spend" />
        <Metric value={tokens.toLocaleString("en-US")} unit="tok" label="tokens" />
        <Metric value={String(calls)} unit={calls === 1 ? "call" : "calls"} label="model" />
        {tools > 0 && <Metric value={String(tools)} unit={tools === 1 ? "tool" : "tools"} label="used" />}
      </div>
    </div>
  );
}

function Metric({ value, unit, label }: { value: string; unit: string; label: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 21, color: "var(--ink)", letterSpacing: "-0.02em", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
        {value}<span style={{ fontSize: 11, color: "var(--ink-3)", marginLeft: 4, letterSpacing: 0 }}>{unit}</span>
      </span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-4)" }}>{label}</span>
    </div>
  );
}

/* ── real usage band (provider-reported, billing-grade) ──────────────────── */
function RealUsageBand({ usage }: { usage?: { present?: boolean; tokens_in?: number; tokens_out?: number; cost_usd?: number } }) {
  if (!usage?.present) return null;
  const cost = usage.cost_usd ?? 0;
  const costText = cost > 0 ? `$${cost.toFixed(cost < 0.01 ? 4 : 2)}` : "$0.00";
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <ReceiptLabel>
        Real usage <span style={{ textTransform: "none", letterSpacing: 0, color: "var(--ochre, #b06a2c)" }}>· provider reported</span>
      </ReceiptLabel>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 28, marginTop: 12 }}>
        <Metric value={costText} unit="USD" label="billed" />
        <Metric value={(usage.tokens_in ?? 0).toLocaleString("en-US")} unit="tok" label="in" />
        <Metric value={(usage.tokens_out ?? 0).toLocaleString("en-US")} unit="tok" label="out" />
      </div>
    </div>
  );
}

/* ── step journal (Blackbox: governor / nightshift / retry / usage) ───────── */
const STEP_META: Record<string, { label: string; trust: boolean; title: string }> = {
  governor:  { label: "Governor", trust: true,  title: "Governor auto-approved this by scope" },
  nightshift:{ label: "Nightshift", trust: false, title: "Fired by a scheduled or triggered loop" },
  retry:     { label: "Retried", trust: false, title: "The step was retried after a failure" },
  usage:     { label: "Usage", trust: false, title: "Provider-reported token usage" },
};

export function stepChipLabel(kind: string): string {
  return STEP_META[kind]?.label ?? kind.replace(/_/g, " ");
}

function StepsReceipt({ steps }: { steps?: Array<{ kind: string; summary?: string; status?: string; artifact_path?: string | null; tokens_in?: number; tokens_out?: number; cost_usd?: number; ts?: number }> }) {
  if (!steps || steps.length === 0) return null;
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <ReceiptLabel>Steps</ReceiptLabel>
      <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {steps.map((s, i) => {
          const meta = STEP_META[s.kind];
          const trust = meta?.trust ?? false;
          const usageText = s.kind === "usage"
            ? `${(s.tokens_in ?? 0).toLocaleString("en-US")}/${(s.tokens_out ?? 0).toLocaleString("en-US")} tok · $${(s.cost_usd ?? 0).toFixed(4)}`
            : "";
          return (
            <li key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <span
                title={meta?.title ?? s.kind}
                style={{
                  flexShrink: 0, marginTop: 1,
                  fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.08em",
                  textTransform: "uppercase", padding: "2px 7px", borderRadius: "var(--r-control)",
                  border: `0.5px solid ${trust ? "var(--ochre, #b06a2c)" : "var(--border)"}`,
                  color: trust ? "var(--ochre, #b06a2c)" : "var(--ink-3)",
                }}
              >
                {stepChipLabel(s.kind)}
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", lineHeight: 1.5 }}>
                  {s.summary || usageText || s.kind}
                </div>
                {s.artifact_path && (
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-4)", marginTop: 3, wordBreak: "break-all" }}>
                    {s.artifact_path}
                  </div>
                )}
                {usageText && s.summary && (
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-4)", marginTop: 2 }}>{usageText}</div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ── approvals receipt (counts + deny-feedback notes) ────────────────────── */
function ApprovalsReceipt({ appr }: { appr: ApprovalSummary }) {
  const requested = appr.requested ?? 0;
  const feedback = appr.feedback ?? [];
  if (!requested && feedback.length === 0) return null;
  const granted = appr.granted ?? 0;
  const denied = appr.denied ?? 0;
  const pending = appr.pending ?? 0;
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <ReceiptLabel>Approvals</ReceiptLabel>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 11 }}>
        {granted > 0 && <Chip tone="good">{granted} approved</Chip>}
        {denied > 0 && <Chip tone="approval">{denied} denied</Chip>}
        {pending > 0 && <Chip tone="neutral">{pending} pending</Chip>}
        {requested > 0 && granted === 0 && denied === 0 && pending === 0 && <Chip tone="neutral">{requested} requested</Chip>}
      </div>
      {feedback.length > 0 && (
        <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {feedback.map((f, i) => (
            <li key={i} className="v-approval" style={{ padding: "10px 13px", display: "flex", gap: 10, alignItems: "flex-start" }}>
              <span className="v-approval-dot" style={{ marginTop: 5, flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--approval-ink)", marginBottom: 3 }}>
                  {f.decision === "deny" ? "Denied" : f.decision === "approve" ? "Approved with note" : "Note"}
                  {f.action_type ? ` · ${f.action_type.replace(/_/g, " ")}` : ""}
                </div>
                <p style={{ margin: 0, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--approval-ink-2)", lineHeight: 1.55 }}>
                  “{f.note}”
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── small parts ───────────────────────────────────────────────────────────*/

function ReceiptLabel({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)" }}>
      {children}
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", gap: 8, padding: "2px 0" }}>
      <span style={{ color: "var(--ink-4)", minWidth: 96 }}>{k}</span>
      <span style={{ color: "var(--ink-2)", wordBreak: "break-word" }}>{v}</span>
    </div>
  );
}

function Chip({ children, tone }: { children: ReactNode; tone: "good" | "neutral" | "approval" }) {
  if (tone === "good") return <span className="v-success-badge" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--font-ui)", fontSize: 11.5 }}><CheckGlyph />{children}</span>;
  if (tone === "approval") return (
    <span className="v-approval-badge" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--font-ui)", fontSize: 11.5 }}>
      <span className="v-approval-dot" />{children}
    </span>
  );
  return (
    <span style={{
      fontFamily: "var(--font-ui)", fontSize: 11.5, padding: "3px 10px", borderRadius: 999,
      border: "0.5px solid var(--border-2)", background: "var(--surface)", color: "var(--ink-2)",
      display: "inline-flex", alignItems: "center", gap: 6,
    }}>
      {children}
    </span>
  );
}

function CheckGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

/* ── privacy: honest reflection of how this task was routed ──────────────── */
function PrivacyReceipt({ privacy, showDetail }: { privacy?: ReceiptPrivacy | null; showDetail: boolean }) {
  if (!privacy) return null;
  const level = privacy.privacy_level;
  if (!level || level === "normal") return null;

  let badge: { text: string; tone: "good" | "neutral" };
  if (privacy.blocked) {
    badge = { text: "Kept local — cloud blocked by your privacy settings", tone: "good" };
  } else if (privacy.cloud_fallback_approved) {
    badge = { text: "Cloud approved for this private task", tone: "neutral" };
  } else if (privacy.provider_selected === "ollama") {
    badge = { text: "Kept local (Ollama)", tone: "good" };
  } else {
    const levelWord = level === "highly_sensitive" ? "Highly sensitive" : "Private";
    const provider = privacy.provider_selected && privacy.provider_selected !== "none" ? ` · ${privacy.provider_selected}` : "";
    badge = { text: `${levelWord}${provider}`, tone: "neutral" };
  }

  const tags = privacy.classification_reason ?? [];

  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <ReceiptLabel>Privacy</ReceiptLabel>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 11 }}>
        <Chip tone={badge.tone === "good" ? "good" : "neutral"}>{badge.text}</Chip>
        {privacy.secrets_detected && showDetail && <Chip tone="neutral">Secrets detected — kept off the cloud</Chip>}
      </div>

      {showDetail && tags.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
          {tags.map((t) => (
            <span key={t} style={{
              fontFamily: "var(--font-mono)", fontSize: 10.5, padding: "2px 8px", borderRadius: 6,
              border: "0.5px solid var(--border-2)", background: "var(--bg-3)", color: "var(--ink-3)",
            }}>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DraftView({ draft }: { draft: EmailDraft }) {
  const isEmail = draft.kind === "email_draft";
  const rows: [string, string][] = isEmail
    ? [["To", draft.to ?? "—"], ["Subject", draft.subject ?? "—"], ["Body", (draft.body ?? "").slice(0, 600)]]
    : [["Title", draft.title ?? "—"], ["When", draft.when ?? "—"], ["Attendees", (draft.attendees ?? []).join(", ") || "—"]];
  return (
    <div style={{ marginTop: 18, padding: "14px 16px", borderRadius: "var(--r-card)", border: "0.5px solid var(--border)", background: "var(--bg-2)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
        <ReceiptLabel>{isEmail ? "Email draft" : "Calendar proposal"}</ReceiptLabel>
        <span title={draft.send_blocked_reason} style={{ fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.08em", color: "var(--ink-2)", border: "0.5px solid var(--border-2)", borderRadius: 5, padding: "2px 7px" }}>
          NOT SENT
        </span>
      </div>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "flex", gap: 10, padding: "3px 0", alignItems: "baseline" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-3)", minWidth: 64 }}>{k}</span>
          <span style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink)", wordBreak: "break-word", whiteSpace: "pre-wrap" }}>{v}</span>
        </div>
      ))}
      <div style={{ marginTop: 10, color: "var(--ink-3)", fontSize: 11.5, fontFamily: "var(--font-ui)", lineHeight: 1.55 }}>
        Review and send it yourself. Vance never sends on its own.
      </div>
    </div>
  );
}

function TaskTimeline({ taskId }: { taskId: string }) {
  const { timeline } = useTaskTimeline(taskId, true);
  if (!timeline?.phases?.length) return null;
  const phases = timeline.phases;
  const doneCount = phases.filter((p) => p.status === "done").length;
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "0.5px solid var(--border)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
        <ReceiptLabel>Timeline</ReceiptLabel>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>{doneCount}/{phases.length}</span>
      </div>
      <div style={{ position: "relative" }}>
        <div style={{ position: "absolute", left: 5, top: 8, bottom: 8, width: 1, background: "var(--border)" }} />
        {phases.map((p) => {
          const done = p.status === "done";
          const na = p.status === "na";
          return (
            <div key={p.phase} style={{ position: "relative", display: "flex", gap: 14, alignItems: "baseline", padding: "5px 0", opacity: na ? 0.38 : 1 }}>
              <span style={{
                position: "relative", zIndex: 1, width: 11, height: 11, borderRadius: "50%",
                flex: "0 0 auto", marginTop: 2, boxSizing: "border-box",
                background: done ? "var(--ink)" : "var(--surface)",
                border: `1.5px solid ${done ? "var(--ink)" : p.status === "pending" ? "var(--ink-3)" : "var(--border-2)"}`,
              }} />
              <span style={{ fontFamily: "var(--font-ui)", color: na ? "var(--ink-3)" : "var(--ink)", minWidth: 150, fontSize: 12.5 }}>{p.label}</span>
              <span style={{ fontFamily: "var(--font-ui)", color: "var(--ink-3)", wordBreak: "break-word", fontSize: 11.5 }}>
                {na ? "—" : p.detail || ""}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ReceiptSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading receipt" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <span className="v-tdd-skel-bar v-shimmer" style={{ width: 220, height: 18 }} />
      <span className="v-tdd-skel-bar v-shimmer" style={{ width: "92%", height: 12 }} />
      <span className="v-tdd-skel-bar v-shimmer" style={{ width: "78%", height: 12 }} />
      <div style={{ display: "flex", gap: 24, marginTop: 6 }}>
        <span className="v-tdd-skel-bar v-shimmer" style={{ width: 64, height: 24 }} />
        <span className="v-tdd-skel-bar v-shimmer" style={{ width: 64, height: 24 }} />
        <span className="v-tdd-skel-bar v-shimmer" style={{ width: 64, height: 24 }} />
      </div>
    </div>
  );
}

// re-export the task state type for callers that want it.
export type { TaskState };
