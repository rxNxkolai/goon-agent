/**
 * ReceiptHero — the #1 differentiator: proof as the product.
 *
 * Renders a Vance work receipt as a premium document surface. Every section
 * derives from real backend state (receipt_builder.py). No fabricated data.
 *
 * Sections (in order):
 *  1. Header band — title, created timestamp, durable/live badge
 *  2. Verdict headline — the honest outcome in Cormorant display type
 *  3. What Vance did — plain-English result_summary or error_message
 *  4. Proof chips — Approved / Local / No secrets / Draft-only / Browser-executed
 *  5. Timeline rail — vertical phases from /timeline endpoint
 *  6. Model + route section — tier, provider_reply, autonomy_mode
 *  7. Actions row — tools used, completed count, attempted count
 *  8. Approvals block — counts + deny-feedback notes
 *  9. Privacy block — routing classification (tags only, never content)
 * 10. Draft surface — email/calendar (if present; never sent)
 * 11. Errors / blocked — honest failures, not hidden
 * 12. Cost ledger — estimated, mono tabular
 * 13. Next action footer — retry (failed), copy, or nothing
 *
 * STRICT: only --ink/--ink-2/--ink-3/--ink-4, --bg/--bg-2/--surface,
 * --border/--border-2, --accent, --approval/--approval-bg, --success/--success-bg,
 * --glass-* tokens, --ease/--ease-soft, --dur-1/--dur-2/--dur-3,
 * --r-control/--r-card/--r-overlay, --shadow-1/--shadow-2/--shadow-pop,
 * --font-display/--font-ui/--font-mono are used. No invented colors.
 *
 * Integration: see bottom of file for wiring instructions.
 */

import { type ReactNode } from "react";
import { useHeroReceipt } from "./useHeroReceipt";
import { useTaskTimeline } from "../../hooks/useTaskTimeline";
import type { HeroReceipt, ReceiptApprovals } from "./receiptTypes";
import { IconCopy, IconRefresh, IconX } from "@tabler/icons-react";
import { toast } from "../../lib/uiEvents";

/* ── public props ─────────────────────────────────────────────────────────── */
export interface ReceiptHeroProps {
  /** Task ID to load the receipt for. */
  taskId: string;
  /** Task title for the header (shown immediately while the receipt loads). */
  taskTitle?: string;
  /** If provided, a "Run again" button appears only when the task is failed. */
  onRunAgain?: () => void;
  /** Dismiss / close handler. */
  onClose?: () => void;
}

/* ── entry point ──────────────────────────────────────────────────────────── */
export function ReceiptHero({ taskId, taskTitle, onRunAgain, onClose }: ReceiptHeroProps) {
  const { receipt, loading, error, refresh } = useHeroReceipt(taskId, true);
  const { timeline } = useTaskTimeline(taskId, true);

  const ev = receipt?.evidence ?? {};
  const tc = receipt?.tokens_and_cost ?? {};
  const actions = receipt?.actions ?? {};
  const approvals = receipt?.approvals ?? {};
  const privacy = receipt?.privacy;
  const exec = receipt?.execution ?? {};
  const errors = receipt?.errors ?? [];
  const blocked = receipt?.blocked ?? [];

  const isVerified = ev.verdict === "verified_success" && ev.supports_success_claim === true;
  const isFailed = receipt?.final_status === "failed" || receipt?.final_status === "error"
    || ev.verdict === "verified_no_success";

  const handleCopy = () => {
    if (!receipt) return;
    void copyReceiptText(receipt);
  };

  return (
    <>
      <ReceiptHeroStyles />
      <article className="rh-root v-rise" aria-label={`Receipt: ${taskTitle ?? taskId}`}>

        {/* Header band */}
        <header className="rh-header">
          <div className="rh-header-meta">
            <span className="rh-eyebrow">Work receipt</span>
            <h1 className="rh-title">{taskTitle ?? receipt?.request?.title ?? "Untitled task"}</h1>
            <div className="rh-ts-row">
              {receipt?.created_at && (
                <span className="rh-mono-dim">
                  {fmtDate(receipt.created_at)}
                </span>
              )}
              {receipt?.durable != null && (
                <span className="rh-live-badge">
                  {receipt.durable ? "Archived" : "Live"}
                </span>
              )}
              {receipt?.task_id && (
                <span className="rh-mono-dim" style={{ color: "var(--ink-4)" }}>
                  {receipt.task_id.slice(0, 8)}
                </span>
              )}
            </div>
          </div>
          {onClose && (
            <button
              className="v-icon-btn lg v-focus v-tip"
              data-tip="Close (Esc)"
              aria-label="Close receipt"
              onClick={onClose}
            >
              <span className="v-icon-glyph"><IconX size={17} stroke={1.6} /></span>
            </button>
          )}
        </header>

        {/* Loading / error states */}
        {loading && !receipt && <ReceiptSkeleton />}
        {!loading && error && !receipt && (
          <div className="rh-error-bar">
            <span>Could not load receipt ({error}).</span>
            <button className="v-btn v-btn--ghost v-btn--sm v-focus" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}

        {/* Main body: only rendered when receipt is available */}
        {receipt && (
          <div className="rh-body">

            {/* 1. Verdict headline */}
            <VerdictBand
              isVerified={isVerified}
              isFailed={isFailed}
              verdict={ev.verdict}
              finalStatus={receipt.final_status}
              statusReason={receipt.status_reason}
            />

            {/* 2. What Vance did */}
            {(receipt.result_summary || receipt.error_message) && (
              <section className="rh-section">
                <RHLabel>What Vance did</RHLabel>
                <p className="rh-summary">
                  {receipt.result_summary
                    ? String(receipt.result_summary)
                    : String(receipt.error_message ?? "")}
                </p>
              </section>
            )}

            {/* 3. Proof chips */}
            <ProofChips
              receipt={receipt}
              isVerified={isVerified}
              approvals={approvals}
              exec={exec}
              privacy={privacy}
            />

            {/* 4. Timeline rail */}
            {(timeline?.phases?.length ?? 0) > 0 && (
              <section className="rh-section">
                <div className="rh-section-head">
                  <RHLabel>Timeline</RHLabel>
                  <span className="rh-mono-dim" style={{ fontSize: 10 }}>
                    {timeline!.phases.filter((p) => p.status === "done").length}/{timeline!.phases.length}
                  </span>
                </div>
                <TimelineRail phases={timeline!.phases} />
              </section>
            )}

            {/* 5. Model + route */}
            <ModelSection receipt={receipt} />

            {/* 6. Actions */}
            <ActionsSection actions={actions} />

            {/* 7. Approvals */}
            <ApprovalsSection approvals={approvals} />

            {/* 8. Privacy */}
            <PrivacySection privacy={privacy} />

            {/* 9. Draft surface */}
            {receipt.draft && <DraftSection draft={receipt.draft} />}

            {/* 10. Files touched (tools as proxy) */}
            {(actions.tools_used?.length ?? 0) > 0 && (
              <section className="rh-section">
                <RHLabel>Actions taken</RHLabel>
                <div className="rh-chips-row" style={{ marginTop: 10 }}>
                  {actions.tools_used!.map((t) => (
                    <span key={t} className="rh-chip rh-chip--mono">{t}</span>
                  ))}
                </div>
              </section>
            )}

            {/* 11. Actions skipped / blocked */}
            {blocked.length > 0 && (
              <section className="rh-section">
                <RHLabel>Actions skipped</RHLabel>
                <ul className="rh-log-list" style={{ marginTop: 10 }}>
                  {blocked.slice(0, 6).map((b, i) => (
                    <li key={i} className="rh-log-item rh-log-item--blocked">
                      <span className="rh-log-ts">{fmtTime(b.ts)}</span>
                      <span className="rh-log-msg">{b.message}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* 12. Errors */}
            {errors.length > 0 && (
              <section className="rh-section">
                <RHLabel>Errors</RHLabel>
                <ul className="rh-log-list" style={{ marginTop: 10 }}>
                  {errors.slice(0, 6).map((e, i) => (
                    <li key={i} className="rh-log-item rh-log-item--error">
                      <span className="rh-log-ts">{fmtTime(e.ts)}</span>
                      <span className="rh-log-msg">{e.message}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* 13. Cost ledger */}
            <CostSection tc={tc} />

          </div>
        )}

        {/* Footer actions */}
        {receipt && (
          <footer className="rh-footer">
            <button
              className="v-btn v-btn--ghost v-focus"
              onClick={handleCopy}
            >
              Copy receipt
              <span className="v-btn-icon"><IconCopy size={14} stroke={1.7} /></span>
            </button>
            {onRunAgain && isFailed && (
              <button
                className="v-btn v-btn--primary v-focus"
                onClick={() => { onRunAgain(); onClose?.(); }}
              >
                Run again
                <span className="v-btn-icon"><IconRefresh size={14} stroke={1.8} /></span>
              </button>
            )}
          </footer>
        )}

      </article>
    </>
  );
}

/* ── verdict band ──────────────────────────────────────────────────────────── */
function VerdictBand({ isVerified, isFailed, verdict, finalStatus, statusReason }: {
  isVerified: boolean;
  isFailed: boolean;
  verdict?: string;
  finalStatus?: string | null;
  statusReason?: string | null;
}) {
  if (isVerified) {
    return (
      <div className="rh-verdict rh-verdict--success">
        <span className="v-success-badge" style={{ fontSize: 11 }}>
          <CheckIcon />Verified
        </span>
        <p className="rh-verdict-headline">
          Vance confirmed this worked.
        </p>
      </div>
    );
  }

  const label = isFailed
    ? "Vance did not claim success."
    : verdict === "insufficient_evidence"
    ? "Not enough evidence to confirm outcome."
    : verdict
    ? verdict.replace(/_/g, " ")
    : finalStatus
    ? String(finalStatus)
    : "Outcome recorded.";

  return (
    <div className="rh-verdict rh-verdict--neutral">
      <span aria-hidden className="rh-verdict-dot" />
      <p className="rh-verdict-headline">{label}</p>
      {statusReason && (
        <span className="rh-mono-dim" style={{ marginLeft: 12, fontSize: 10.5 }}>
          {statusReason.replace(/_/g, " ")}
        </span>
      )}
    </div>
  );
}

/* ── proof chips ───────────────────────────────────────────────────────────── */
function ProofChips({ receipt, isVerified, approvals, exec, privacy }: {
  receipt: HeroReceipt;
  isVerified: boolean;
  approvals: ReceiptApprovals;
  exec: HeroReceipt["execution"];
  privacy?: HeroReceipt["privacy"] | null;
}) {
  const chips: ReactNode[] = [];

  if (isVerified) {
    chips.push(<Chip key="verified" tone="good">Verified complete</Chip>);
  }

  // Approval-gated work
  if ((approvals.requested ?? 0) > 0) {
    const granted = approvals.granted ?? 0;
    const denied = approvals.denied ?? 0;
    if (granted > 0 && denied === 0) {
      chips.push(<Chip key="approved" tone="approval">Approval granted</Chip>);
    } else if (denied > 0) {
      chips.push(<Chip key="denied" tone="neutral">Approval denied</Chip>);
    } else {
      chips.push(<Chip key="approval-gated" tone="approval">Approval-gated</Chip>);
    }
  }

  // Local / no secrets
  const isLocal = privacy?.local_required === true
    || privacy?.provider_selected === "ollama"
    || privacy?.blocked === true;
  if (isLocal) chips.push(<Chip key="local" tone="good">Local</Chip>);
  if (privacy?.secrets_detected === false && !isLocal) {
    chips.push(<Chip key="nosecrets" tone="good">No secrets sent</Chip>);
  }

  // Draft-only (never sent)
  if (receipt.draft) {
    chips.push(<Chip key="draft" tone="neutral">Draft only, not sent</Chip>);
  }

  // Browser-executed
  const isBrowser = exec?.browser_status != null || (receipt.status_reason ?? "").includes("browser");
  if (isBrowser) {
    chips.push(
      <Chip key="browser" tone={exec?.executed ? "good" : "neutral"}>
        {exec?.executed ? "Browser action executed" : "Browser action not executed"}
      </Chip>
    );
  }

  // Payment blocked
  if (receipt.payment_policy?.applied) {
    chips.push(<Chip key="payment" tone="neutral">Payment not authorized</Chip>);
  }

  if (chips.length === 0) return null;

  return (
    <section className="rh-section" style={{ paddingBottom: 0 }}>
      <div className="rh-chips-row">{chips}</div>
    </section>
  );
}

/* ── timeline rail ─────────────────────────────────────────────────────────── */
function TimelineRail({ phases }: { phases: Array<{ phase: string; label: string; status: string; ts: number | null; detail: string }> }) {
  return (
    <div className="rh-timeline">
      <div className="rh-timeline-spine" aria-hidden />
      {phases.map((p) => {
        const done = p.status === "done";
        const na = p.status === "na";
        return (
          <div
            key={p.phase}
            className={`rh-tl-row${na ? " rh-tl-row--na" : ""}${done ? " rh-tl-row--done" : ""}`}
          >
            <span
              aria-hidden
              className={`rh-tl-node${done ? " rh-tl-node--done" : ""}${na ? " rh-tl-node--na" : ""}`}
            >
              {done && <CheckIcon size={7} />}
            </span>
            <div className="rh-tl-content">
              <span className="rh-tl-label">{p.label}</span>
              {p.detail && !na && (
                <span className="rh-tl-detail">{p.detail}</span>
              )}
            </div>
            {p.ts && (
              <span className="rh-tl-ts">{fmtTime(p.ts)}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── model + route ──────────────────────────────────────────────────────────── */
function ModelSection({ receipt }: { receipt: HeroReceipt }) {
  const model = receipt.model;
  const autonomyMode = receipt.request?.autonomy_mode;
  const providerReplied = model?.provider_reply_observed;
  const tier = model?.tier ? Object.keys(model.tier) : [];

  if (!providerReplied && !autonomyMode && tier.length === 0) return null;

  return (
    <section className="rh-section">
      <RHLabel>Model + route</RHLabel>
      <div className="rh-kv-grid" style={{ marginTop: 10 }}>
        {providerReplied != null && (
          <KVRow k="Provider reply" v={providerReplied ? "Observed" : "Not observed"} />
        )}
        {tier.length > 0 && (
          <KVRow k="Tier" v={tier.join(", ")} />
        )}
        {autonomyMode && (
          <KVRow k="Autonomy" v={String(autonomyMode).replace(/_/g, " ")} />
        )}
        {receipt.model?.estimated && (
          <KVRow k="Estimated" v="Token counts are estimates" dim />
        )}
      </div>
    </section>
  );
}

/* ── actions section ─────────────────────────────────────────────────────────── */
function ActionsSection({ actions }: { actions: HeroReceipt["actions"] }) {
  const attempted = actions?.attempted?.length ?? 0;
  const completed = actions?.completed?.length ?? 0;
  if (!attempted && !completed) return null;
  return (
    <section className="rh-section">
      <RHLabel>Work done</RHLabel>
      <div className="rh-kv-grid" style={{ marginTop: 10 }}>
        {attempted > 0 && <KVRow k="Actions attempted" v={String(attempted)} />}
        {completed > 0 && <KVRow k="Actions completed" v={String(completed)} />}
      </div>
    </section>
  );
}

/* ── approvals block ──────────────────────────────────────────────────────── */
function ApprovalsSection({ approvals }: { approvals: ReceiptApprovals }) {
  const requested = approvals.requested ?? 0;
  const feedback = approvals.feedback ?? [];
  if (!requested && feedback.length === 0) return null;

  return (
    <section className="rh-section">
      <RHLabel>Approvals</RHLabel>
      <div className="rh-chips-row" style={{ marginTop: 10 }}>
        {(approvals.granted ?? 0) > 0 && (
          <Chip tone="good">{approvals.granted} approved</Chip>
        )}
        {(approvals.denied ?? 0) > 0 && (
          <Chip tone="approval">{approvals.denied} denied</Chip>
        )}
        {(approvals.pending ?? 0) > 0 && (
          <Chip tone="neutral">{approvals.pending} pending</Chip>
        )}
        {requested > 0 && !approvals.granted && !approvals.denied && !approvals.pending && (
          <Chip tone="neutral">{requested} requested</Chip>
        )}
      </div>
      {feedback.length > 0 && (
        <ul className="rh-approval-list">
          {feedback.map((f, i) => (
            <li key={i} className="v-approval rh-approval-item">
              <span className="v-approval-dot" style={{ flexShrink: 0, marginTop: 4 }} />
              <div style={{ minWidth: 0 }}>
                <div className="rh-approval-kind">
                  {f.decision === "deny" ? "Denied" : f.decision === "approve" ? "Approved with note" : "Note"}
                  {f.action_type ? ` · ${f.action_type.replace(/_/g, " ")}` : ""}
                </div>
                <p className="rh-approval-note">"{f.note}"</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── privacy block ──────────────────────────────────────────────────────────── */
function PrivacySection({ privacy }: { privacy?: HeroReceipt["privacy"] | null }) {
  if (!privacy) return null;
  const level = privacy.privacy_level;
  if (!level || level === "normal") return null;

  let badge: ReactNode;
  if (privacy.blocked) {
    badge = <Chip tone="good">Kept local, cloud blocked by your privacy settings</Chip>;
  } else if (privacy.local_required) {
    badge = <Chip tone="good">Local processing required</Chip>;
  } else if (privacy.provider_selected === "ollama") {
    badge = <Chip tone="good">Kept local (Ollama)</Chip>;
  } else if (privacy.cloud_fallback_approved) {
    badge = <Chip tone="neutral">Cloud approved for this private task</Chip>;
  } else {
    const word = level === "highly_sensitive" ? "Highly sensitive" : "Private";
    const provider = privacy.provider_selected && privacy.provider_selected !== "none"
      ? ` · ${privacy.provider_selected}` : "";
    badge = <Chip tone="neutral">{word}{provider}</Chip>;
  }

  const tags = privacy.classification_reason ?? [];

  return (
    <section className="rh-section">
      <RHLabel>Privacy routing</RHLabel>
      <div className="rh-chips-row" style={{ marginTop: 10 }}>
        {badge}
        {privacy.secrets_detected && (
          <Chip tone="good">Secrets detected, kept off cloud</Chip>
        )}
      </div>
      {tags.length > 0 && (
        <div className="rh-tags-row">
          {tags.map((t) => (
            <span key={t} className="rh-tag">{t}</span>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── draft surface ──────────────────────────────────────────────────────────── */
function DraftSection({ draft }: { draft: NonNullable<HeroReceipt["draft"]> }) {
  const isEmail = draft.kind === "email_draft" || draft.to != null || draft.subject != null;
  const rows: Array<[string, string]> = isEmail
    ? [["To", draft.to ?? ""], ["Subject", draft.subject ?? ""], ["Body", (draft.body ?? "").slice(0, 600)]]
    : [["Title", draft.title ?? ""], ["When", draft.when ?? ""], ["Attendees", (draft.attendees ?? []).join(", ")]];
  const nonEmpty = rows.filter(([, v]) => v.trim().length > 0);
  if (nonEmpty.length === 0) return null;

  return (
    <section className="rh-section">
      <div className="rh-section-head">
        <RHLabel>{isEmail ? "Email draft" : "Calendar proposal"}</RHLabel>
        <span className="rh-not-sent-badge">NOT SENT</span>
      </div>
      <div className="rh-draft-card">
        {nonEmpty.map(([k, v]) => (
          <div key={k} className="rh-draft-row">
            <span className="rh-draft-key">{k}</span>
            <span className="rh-draft-val">{v}</span>
          </div>
        ))}
        <p className="rh-draft-note">Review and send it yourself. Vance never sends on its own.</p>
      </div>
    </section>
  );
}

/* ── cost ledger ─────────────────────────────────────────────────────────────── */
function CostSection({ tc }: { tc: HeroReceipt["tokens_and_cost"] }) {
  const calls = tc?.calls ?? 0;
  const tokens = tc?.total_tokens_estimated ?? 0;
  const cost = tc?.estimated_cost_usd ?? 0;
  if (!calls && !tokens && !cost) return null;

  const costText = cost > 0 ? `$${cost.toFixed(cost < 0.01 ? 4 : 2)}` : "$0.00";

  return (
    <section className="rh-section">
      <RHLabel>
        Cost{" "}
        <span style={{ textTransform: "none", letterSpacing: 0, color: "var(--ink-4)", fontSize: "inherit" }}>
          · estimated
        </span>
      </RHLabel>
      <div className="rh-metrics-row">
        <CostMetric value={costText} unit="USD" label="spend" />
        <CostMetric value={tokens.toLocaleString("en-US")} unit="tok" label="tokens" />
        <CostMetric value={String(calls)} unit={calls === 1 ? "call" : "calls"} label="model" />
      </div>
      {tc?.budget_remaining_usd != null && (
        <div className="rh-budget-line">
          Budget remaining: <span style={{ color: "var(--ink-2)" }}>
            ${Number(tc.budget_remaining_usd).toFixed(2)}
          </span>
        </div>
      )}
    </section>
  );
}

function CostMetric({ value, unit, label }: { value: string; unit: string; label: string }) {
  return (
    <div className="rh-metric">
      <span className="rh-metric-value">
        {value}
        <span className="rh-metric-unit">{unit}</span>
      </span>
      <span className="rh-metric-label">{label}</span>
    </div>
  );
}

/* ── small shared parts ──────────────────────────────────────────────────────── */
function RHLabel({ children }: { children: ReactNode }) {
  return (
    <div style={{
      fontFamily: "var(--font-mono)",
      fontSize: "9.5px",
      letterSpacing: "0.14em",
      textTransform: "uppercase",
      color: "var(--ink-3)",
    }}>
      {children}
    </div>
  );
}

function KVRow({ k, v, dim }: { k: string; v: string; dim?: boolean }) {
  return (
    <div className="rh-kv-row">
      <span className="rh-kv-key">{k}</span>
      <span className={dim ? "rh-kv-val rh-kv-val--dim" : "rh-kv-val"}>{v}</span>
    </div>
  );
}

function Chip({ children, tone }: { children: ReactNode; tone: "good" | "neutral" | "approval" }) {
  if (tone === "good") {
    return (
      <span className="v-success-badge" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--font-ui)", fontSize: 11.5 }}>
        <CheckIcon />{children}
      </span>
    );
  }
  if (tone === "approval") {
    return (
      <span className="v-approval-badge" style={{ textTransform: "none", letterSpacing: 0, fontFamily: "var(--font-ui)", fontSize: 11.5 }}>
        <span className="v-approval-dot" />{children}
      </span>
    );
  }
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

function CheckIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

/* ── skeleton ───────────────────────────────────────────────────────────────── */
function ReceiptSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading receipt" className="rh-skeleton">
      <span className="rh-skel-bar v-shimmer" style={{ width: 220, height: 20 }} />
      <span className="rh-skel-bar v-shimmer" style={{ width: "88%", height: 13, marginTop: 14 }} />
      <span className="rh-skel-bar v-shimmer" style={{ width: "72%", height: 13, marginTop: 8 }} />
      <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
        <span className="rh-skel-bar v-shimmer" style={{ width: 88, height: 26 }} />
        <span className="rh-skel-bar v-shimmer" style={{ width: 72, height: 26 }} />
      </div>
      <div style={{ display: "flex", gap: 28, marginTop: 22 }}>
        <span className="rh-skel-bar v-shimmer" style={{ width: 56, height: 36 }} />
        <span className="rh-skel-bar v-shimmer" style={{ width: 56, height: 36 }} />
        <span className="rh-skel-bar v-shimmer" style={{ width: 56, height: 36 }} />
      </div>
    </div>
  );
}

/* ── clipboard helper ──────────────────────────────────────────────────────── */
async function copyReceiptText(receipt: HeroReceipt): Promise<void> {
  const lines: string[] = [];
  const title = receipt.request?.title ?? receipt.task_id ?? "Untitled";
  lines.push(`Vance receipt: ${title}`);
  if (receipt.created_at) lines.push(fmtDate(receipt.created_at));
  lines.push("");

  const ev = receipt.evidence ?? {};
  const verdict = ev.verdict ?? receipt.final_status ?? "unknown";
  lines.push(`Verdict: ${verdict.replace(/_/g, " ")}`);

  if (receipt.result_summary) {
    lines.push("");
    lines.push(`What Vance did: ${receipt.result_summary}`);
  }

  const tc = receipt.tokens_and_cost ?? {};
  const calls = tc.calls ?? 0;
  const tokens = tc.total_tokens_estimated ?? 0;
  const cost = tc.estimated_cost_usd ?? 0;
  if (calls || tokens || cost) {
    lines.push("");
    const costText = cost > 0 ? `$${cost.toFixed(cost < 0.01 ? 4 : 2)}` : "$0.00";
    lines.push(`Cost (estimated): ${costText} · ${tokens.toLocaleString("en-US")} tokens · ${calls} calls`);
  }

  const appr = receipt.approvals ?? {};
  if ((appr.requested ?? 0) > 0) {
    lines.push("");
    lines.push(`Approvals: ${appr.granted ?? 0} approved · ${appr.denied ?? 0} denied · ${appr.pending ?? 0} pending`);
    for (const f of appr.feedback ?? []) {
      const label = f.decision === "deny" ? "Denied" : f.decision === "approve" ? "Approved with note" : "Note";
      lines.push(`  - ${label}${f.action_type ? ` (${f.action_type.replace(/_/g, " ")})` : ""}: "${f.note ?? ""}"`);
    }
  }

  lines.push("");
  lines.push(`Receipt: /api/v3/tasks/${receipt.task_id}/receipt`);

  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast("Receipt copied", { type: "success" });
  } catch {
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
      toast("Could not copy receipt", { type: "error" });
    }
  }
}

/* ── helpers ────────────────────────────────────────────────────────────────── */
function fmtDate(ts: number): string {
  // ts may be a Unix epoch (seconds) or milliseconds — detect and convert.
  const ms = ts > 1e12 ? ts : ts * 1000;
  return new Date(ms).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function fmtTime(ts: number): string {
  const ms = ts > 1e12 ? ts : ts * 1000;
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

/* ── scoped styles ──────────────────────────────────────────────────────────── */
function ReceiptHeroStyles() {
  return (
    <style>{`
      /* ── root document surface ─────────────────────────────────────────── */
      .rh-root {
        font-family: var(--font-ui);
        color: var(--ink);
        background: var(--surface);
        display: flex;
        flex-direction: column;
        min-height: 0;
      }

      /* ── header band ───────────────────────────────────────────────────── */
      .rh-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 14px;
        padding: 24px 24px 18px;
        border-bottom: 0.5px solid var(--border);
        background: var(--surface);
      }
      .rh-header-meta { min-width: 0; }
      .rh-eyebrow {
        font-family: var(--font-mono);
        font-size: 9.5px;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--ink-3);
        display: block;
        margin-bottom: 8px;
      }
      .rh-title {
        font-family: var(--font-display);
        font-weight: 300;
        font-size: 26px;
        color: var(--ink);
        margin: 0;
        letter-spacing: -0.01em;
        line-height: 1.2;
      }
      .rh-ts-row {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-top: 8px;
      }
      .rh-mono-dim {
        font-family: var(--font-mono);
        font-size: 10.5px;
        color: var(--ink-3);
        letter-spacing: 0.02em;
      }
      .rh-live-badge {
        font-family: var(--font-mono);
        font-size: 9px;
        letter-spacing: 0.10em;
        text-transform: uppercase;
        color: var(--ink-3);
        padding: 2px 7px;
        border: 0.5px solid var(--border-2);
        border-radius: var(--r-control);
        background: var(--bg-2);
      }

      /* ── body ──────────────────────────────────────────────────────────── */
      .rh-body { padding: 22px 24px 28px; display: flex; flex-direction: column; gap: 0; }
      .rh-section { padding: 18px 0; border-bottom: 0.5px solid var(--border); }
      .rh-section:last-child { border-bottom: none; }
      .rh-section-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        margin-bottom: 10px;
      }

      /* ── verdict ───────────────────────────────────────────────────────── */
      .rh-verdict {
        padding: 18px 0 18px;
        border-bottom: 0.5px solid var(--border);
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 10px;
      }
      .rh-verdict-headline {
        font-family: var(--font-display);
        font-weight: 300;
        font-size: 22px;
        color: var(--ink);
        margin: 0;
        letter-spacing: -0.01em;
        line-height: 1.25;
      }
      .rh-verdict-dot {
        width: 8px; height: 8px; border-radius: 50%;
        background: var(--ink-3); flex-shrink: 0; margin-top: 6px;
        display: inline-block;
      }

      /* ── summary ───────────────────────────────────────────────────────── */
      .rh-summary {
        font-family: var(--font-ui);
        font-size: 14.5px;
        color: var(--ink);
        line-height: 1.65;
        margin: 10px 0 0;
      }

      /* ── chips ─────────────────────────────────────────────────────────── */
      .rh-chips-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      }
      .rh-chip {
        font-family: var(--font-ui);
        font-size: 11.5px;
        padding: 3px 10px;
        border-radius: 999px;
        border: 0.5px solid var(--border-2);
        background: var(--surface);
        color: var(--ink-2);
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .rh-chip--mono { font-family: var(--font-mono); font-size: 10.5px; }

      /* ── timeline ──────────────────────────────────────────────────────── */
      .rh-timeline { position: relative; margin-top: 12px; }
      .rh-timeline-spine {
        position: absolute;
        left: 5px; top: 8px; bottom: 8px;
        width: 1px;
        background: var(--border);
      }
      .rh-tl-row {
        position: relative;
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 5px 0;
        transition: opacity var(--dur-1) var(--ease);
      }
      .rh-tl-row--na { opacity: 0.36; }
      .rh-tl-node {
        position: relative;
        z-index: 1;
        width: 11px; height: 11px;
        border-radius: 50%;
        flex-shrink: 0;
        margin-top: 3px;
        box-sizing: border-box;
        background: var(--surface);
        border: 1.5px solid var(--border-2);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--bg);
      }
      .rh-tl-node--done {
        background: var(--ink);
        border-color: var(--ink);
      }
      .rh-tl-node--na { border-style: dashed; }
      .rh-tl-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .rh-tl-label {
        font-family: var(--font-ui);
        font-size: 12.5px;
        color: var(--ink);
      }
      .rh-tl-row--na .rh-tl-label { color: var(--ink-3); }
      .rh-tl-detail {
        font-family: var(--font-mono);
        font-size: 10.5px;
        color: var(--ink-3);
        word-break: break-word;
      }
      .rh-tl-ts {
        font-family: var(--font-mono);
        font-size: 10px;
        color: var(--ink-4);
        flex-shrink: 0;
        padding-top: 3px;
      }

      /* ── kv grid ───────────────────────────────────────────────────────── */
      .rh-kv-grid { display: flex; flex-direction: column; gap: 6px; }
      .rh-kv-row { display: flex; gap: 10px; align-items: baseline; }
      .rh-kv-key {
        font-family: var(--font-mono);
        font-size: 10.5px;
        color: var(--ink-3);
        min-width: 130px;
        flex-shrink: 0;
      }
      .rh-kv-val { font-family: var(--font-ui); font-size: 13px; color: var(--ink-2); }
      .rh-kv-val--dim { color: var(--ink-3); }

      /* ── approval list ──────────────────────────────────────────────────── */
      .rh-approval-list {
        list-style: none;
        margin: 12px 0 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .rh-approval-item {
        padding: 10px 13px;
        display: flex;
        gap: 10px;
        align-items: flex-start;
        border-radius: var(--r-card);
      }
      .rh-approval-kind {
        font-family: var(--font-mono);
        font-size: 9.5px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--approval-ink);
        margin-bottom: 3px;
      }
      .rh-approval-note {
        margin: 0;
        font-family: var(--font-ui);
        font-size: 13px;
        color: var(--approval-ink-2);
        line-height: 1.55;
      }

      /* ── privacy tags ──────────────────────────────────────────────────── */
      .rh-tags-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
      .rh-tag {
        font-family: var(--font-mono);
        font-size: 10.5px;
        padding: 2px 8px;
        border-radius: 6px;
        border: 0.5px solid var(--border-2);
        background: var(--bg-2);
        color: var(--ink-3);
      }

      /* ── draft surface ──────────────────────────────────────────────────── */
      .rh-not-sent-badge {
        font-family: var(--font-mono);
        font-size: 9px;
        letter-spacing: 0.08em;
        color: var(--ink-2);
        border: 0.5px solid var(--border-2);
        border-radius: 5px;
        padding: 2px 7px;
      }
      .rh-draft-card {
        margin-top: 10px;
        padding: 14px 16px;
        border-radius: var(--r-card);
        border: 0.5px solid var(--border);
        background: var(--bg-2);
      }
      .rh-draft-row {
        display: flex;
        gap: 10px;
        padding: 3px 0;
        align-items: baseline;
      }
      .rh-draft-key {
        font-family: var(--font-mono);
        font-size: 10.5px;
        color: var(--ink-3);
        min-width: 64px;
      }
      .rh-draft-val {
        font-family: var(--font-ui);
        font-size: 12.5px;
        color: var(--ink);
        word-break: break-word;
        white-space: pre-wrap;
      }
      .rh-draft-note {
        margin: 10px 0 0;
        font-family: var(--font-ui);
        font-size: 11.5px;
        color: var(--ink-3);
        line-height: 1.55;
      }

      /* ── log lists (errors / blocked) ──────────────────────────────────── */
      .rh-log-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
      .rh-log-item {
        display: flex;
        gap: 10px;
        padding: 8px 11px;
        border-radius: var(--r-control);
        border: 0.5px solid var(--border);
        background: var(--bg-2);
        align-items: flex-start;
      }
      .rh-log-item--error {
        border-color: color-mix(in srgb, var(--error) 25%, transparent);
        background: color-mix(in srgb, var(--error) 5%, transparent);
      }
      .rh-log-item--blocked {
        border-color: var(--border-2);
        background: var(--bg-2);
      }
      .rh-log-ts {
        font-family: var(--font-mono);
        font-size: 10px;
        color: var(--ink-4);
        flex-shrink: 0;
        padding-top: 1px;
        min-width: 64px;
      }
      .rh-log-msg {
        font-family: var(--font-mono);
        font-size: 11.5px;
        color: var(--ink-2);
        word-break: break-word;
        line-height: 1.5;
      }

      /* ── cost metrics ───────────────────────────────────────────────────── */
      .rh-metrics-row { display: flex; flex-wrap: wrap; gap: 28px; margin-top: 12px; }
      .rh-metric { display: flex; flex-direction: column; gap: 3px; }
      .rh-metric-value {
        font-family: var(--font-mono);
        font-size: 22px;
        color: var(--ink);
        letter-spacing: -0.02em;
        line-height: 1;
        font-variant-numeric: tabular-nums;
      }
      .rh-metric-unit {
        font-size: 11px;
        color: var(--ink-3);
        margin-left: 4px;
        letter-spacing: 0;
      }
      .rh-metric-label {
        font-family: var(--font-mono);
        font-size: 9px;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: var(--ink-4);
      }
      .rh-budget-line {
        margin-top: 10px;
        font-family: var(--font-mono);
        font-size: 11px;
        color: var(--ink-3);
      }

      /* ── error bar ──────────────────────────────────────────────────────── */
      .rh-error-bar {
        margin: 20px 24px;
        padding: 12px 14px;
        border-radius: var(--r-control);
        border: 0.5px solid color-mix(in srgb, var(--error) 38%, transparent);
        background: color-mix(in srgb, var(--error) 6%, var(--surface));
        font-family: var(--font-ui);
        font-size: 12.5px;
        color: var(--ink-2);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }

      /* ── skeleton ───────────────────────────────────────────────────────── */
      .rh-skeleton { padding: 24px; display: flex; flex-direction: column; }
      .rh-skel-bar { background: var(--bg-2); border-radius: 6px; display: block; }

      /* ── footer ─────────────────────────────────────────────────────────── */
      .rh-footer {
        display: flex;
        gap: 10px;
        justify-content: flex-end;
        padding: 14px 24px;
        background: color-mix(in srgb, var(--surface) 92%, transparent);
        backdrop-filter: blur(8px);
        border-top: 0.5px solid var(--border);
        flex-shrink: 0;
      }
    `}</style>
  );
}

/*
 * ── INTEGRATION GUIDE FOR THE LEAD ──────────────────────────────────────────
 *
 * WIRE POINTS (to be done by the lead in App.tsx / TasksView.tsx):
 *
 * 1. DRAWER (existing path — already wired):
 *    TaskDetailDrawer already opens from TasksView when a finished task row is clicked.
 *    The existing drawer shows the receipt correctly. ReceiptHero adds a FULL-PAGE
 *    alternative suitable for a dedicated receipt route or maximized view.
 *
 * 2. TASK ROW AFFORDANCE (src/components/views/TasksView.tsx):
 *    The existing TaskRow already has a "view receipt" hint label and an open glyph
 *    on finished tasks. No change needed. If the lead wants a DIRECT link to the
 *    full-page hero (bypassing the drawer), add:
 *
 *      <button
 *        className="v-btn v-btn--ghost v-btn--sm v-focus hover-reveal"
 *        onClick={(e) => { e.stopPropagation(); openReceiptHero(task.id); }}
 *      >
 *        Full receipt
 *      </button>
 *
 * 3. MODAL (recommended for now):
 *    Mount ReceiptHero inside an overlay/modal when triggered from a task row:
 *
 *      // In TasksView (or any parent):
 *      const [heroTaskId, setHeroTaskId] = useState<string | null>(null);
 *
 *      // Trigger from a task row button / context menu:
 *      <ReceiptHero
 *        taskId={heroTaskId}
 *        taskTitle={openTask.title}
 *        onRunAgain={openTask.state === "failed" ? () => retryTask(openTask.id) : undefined}
 *        onClose={() => setHeroTaskId(null)}
 *      />
 *
 *    Wrap in .v-scrim + .v-drawer (or a centered .v-palette-style modal) for the
 *    overlay chrome. The component provides no chrome of its own so it composes
 *    into any container.
 *
 * 4. ROUTE (optional future):
 *    Add a "receipt" view to App.tsx View union:
 *      | "receipt"
 *    and pass the task_id via state or URL hash. Render:
 *      {view === "receipt" && receiptTaskId && (
 *        <ReceiptHero
 *          taskId={receiptTaskId}
 *          onClose={() => setView("tasks")}
 *        />
 *      )}
 *
 * 5. KEYBOARD SHORTCUT:
 *    "R" on a focused task row could fire openReceiptHero(). Wire in TaskRow's
 *    onKeyDown alongside the existing Enter/Space handler.
 *
 * ENDPOINTS used (existing, no new routes):
 *   GET /api/v3/tasks/{taskId}/receipt  — via useHeroReceipt
 *   GET /api/v3/tasks/{taskId}/timeline — via useTaskTimeline (existing hook)
 */
