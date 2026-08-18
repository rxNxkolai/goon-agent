/**
 * Vance v3 — Approval Center.
 *
 * The one room in the app where ochre lives. Every approval is a warm trust
 * surface (.v-approval) opened by an action-preview card: a risk-tier badge,
 * what Vance will do (action type + summary), where it goes (destination /
 * data involved), and a plain-language reason it needs a human. Below the
 * preview sits a clear verb hierarchy:
 *
 *   A — Approve            (the weighted, solid-ochre primary)
 *   E — Edit then run      (inline-edit the proposed payload, then approve;
 *                           only shown when the approval declares editable_fields)
 *   D — Reject             (deny, with an optional feedback note so Vance learns)
 *
 * Keyboard: with exactly one approval focused (or a single item in the queue),
 * A approves, E opens the editor, D opens the reject-note. Esc backs out of any
 * open editor.
 *
 * Honesty notes (see integration handoff): "Ask a question" is intentionally
 * absent — its backend (`/clarify/respond`) is a Phase 6 stub, so showing the
 * control would be a dead end. Edit-then-run renders only when the approval
 * actually exposes `editable_fields`; the current native pending shape does not
 * surface them yet, so the verb stays dormant until the backend does.
 */
import { useEffect, useRef, useState, type ReactNode, type CSSProperties, type RefObject } from "react";
import { usePendingApprovals, type ApprovalItem } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals, type BridgeApprovalItem } from "../../hooks/useBridgeApprovals";
import { useTrustRules, domainOf, type TrustRule } from "../../hooks/useTrustRules";
import { useDiagnostics } from "../../hooks/useDiagnostics";
import { denyWithFeedback } from "../../lib/approvalFeedback";
import { toast } from "../../lib/uiEvents";

type Combined =
  | { kind: "autonomy"; raw: ApprovalItem }
  | { kind: "bridge"; raw: BridgeApprovalItem };

interface BrowserApprovalPayload {
  action_type?: string;
  action_class?: string | null;
  domain?: string | null;
  destination?: string | null;
}

// The full native pending payload Vance surfaces today (approvals.py _native_shape):
// action_type, title, summary, risk_level, destination, domain, action_class.
// editable_fields / proposed_payload are read defensively — they only appear when
// the backend grows the native shape, at which point Edit-then-run lights up.
interface NativePayload {
  action_type?: string;
  title?: string;
  summary?: string | null;
  risk_level?: string | null;
  destination?: string | null;
  domain?: string | null;
  action_class?: string | null;
  data_involved?: string | null;
  reason?: string | null;
  editable_fields?: string[] | null;
  proposed_payload?: Record<string, unknown> | null;
}

function nativePayload(item: ApprovalItem): NativePayload {
  return (item.payload as NativePayload | null) ?? {};
}

/**
 * A human title for an approval card. Prefers the payload's own title or
 * summary, then a plain-language label derived from the action type or kind.
 * Never shows the raw internal task id (e.g. "task_491").
 */
function approvalCardTitle(item: ApprovalItem, p: NativePayload): string {
  const title = (p.title ?? "").trim();
  if (title) return title;
  const summary = (p.summary ?? "").trim();
  if (summary) return summary;
  const action = (p.action_type ?? "").replace(/_/g, " ").trim();
  if (action) return action.charAt(0).toUpperCase() + action.slice(1);
  switch (item.kind) {
    case "archive_batch": return "Clean up your inbox";
    case "draft": return "A draft to review";
    default: return "An action to review";
  }
}

function browserPayload(item: ApprovalItem): BrowserApprovalPayload | null {
  const p = item.payload as BrowserApprovalPayload | null;
  if (p && typeof p.action_type === "string" && p.action_type.startsWith("browser_")) return p;
  return null;
}

// Detect a privacy cloud-fallback approval — a private task asking whether it may
// use the cloud. The action type can arrive on payload.action_type or item.type.
function isPrivacyCloudFallback(item: ApprovalItem): boolean {
  const TYPE = "privacy_cloud_fallback";
  const itemType = (item as { type?: string }).type;
  if (itemType === TYPE) return true;
  const p = item.payload as { action_type?: string; type?: string } | null;
  return Boolean(p && (p.action_type === TYPE || p.type === TYPE));
}

// Friendly, calm copy for special approval kinds. Reuses existing approve/deny —
// only the displayed labels/copy change.
interface ApprovalCopy {
  source: string;
  title: string;
  body: string;
  risk: string;
  approveLabel: string;
  denyLabel: string;
}

function approvalCopyFor(item: ApprovalItem): ApprovalCopy | null {
  if (isPrivacyCloudFallback(item)) {
    return {
      source: "Privacy",
      title: "This task contains private information",
      body: "A private task is asking to leave your machine. Approve cloud processing for this one task, or keep it local to stop here.",
      risk: "Sends this task's content to the cloud, just this once.",
      approveLabel: "Allow cloud once",
      denyLabel: "Keep local",
    };
  }
  return null;
}

/** The domain + safe action class for a browser approval (for trust promote). */
function trustTarget(item: ApprovalItem): { domain: string; actionClass: string } | null {
  const p = browserPayload(item);
  if (!p) return null;
  const actionClass = p.action_class ?? (p.action_type ? p.action_type.replace(/^browser_/, "") : "");
  const domain = domainOf(p.domain ?? p.destination ?? "");
  if (!domain || !actionClass) return null;
  return { domain, actionClass };
}

// Plain-language risk line for a generic autonomy item, so the user always knows
// what they are weighing before they approve. Honest, never inflated.
function autonomyRisk(item: ApprovalItem): string {
  const target = trustTarget(item);
  if (target) return `Acts on ${target.domain} (${target.actionClass.replace(/_/g, " ")}). Safe and reversible.`;
  switch (item.kind) {
    case "draft":         return "Prepares a draft for you to review. Nothing is sent.";
    case "archive_batch": return "Archives a batch of items. Reversible from your inbox.";
    default:              return "Vance is paused on this step until you decide.";
  }
}

// Risk tier from the backend's coarse risk_level ("high" | "blocked") or a
// bridge risk string. Drives the preview badge + the dot weight in the card.
type Tier = "low" | "elevated" | "blocked";
function tierOf(risk: string | null | undefined): Tier {
  const r = (risk ?? "").toLowerCase();
  if (r === "blocked" || r === "critical") return "blocked";
  if (r === "high" || r === "elevated") return "elevated";
  return "low";
}
function tierLabel(t: Tier): string {
  return t === "blocked" ? "Blocked" : t === "elevated" ? "Needs you" : "Routine";
}

// "Why approval is needed" — honest, derived from what we actually know.
function whyApprovalNeeded(tier: Tier, actionType: string): string {
  if (tier === "blocked")
    return "This class of action is hard-blocked. Approving here records your call; Vance still refuses anything it cannot do safely.";
  if (actionType.startsWith("browser_"))
    return "It acts in a live browser session, so Vance pauses for your go-ahead before touching the page.";
  if (actionType.startsWith("draft"))
    return "It prepares something on your behalf. Vance pauses so you can read it before anything leaves your machine.";
  return "It crosses a threshold you asked Vance to check with you on first.";
}

export function ApprovalCenterView() {
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();
  const trust = useTrustRules();
  const { diagnostics } = useDiagnostics();
  const mode = diagnostics?.vance_mode?.active ?? "simple";
  const [proceedMsg, setProceedMsg] = useState<{ text: string; tone: "good" | "neutral" | "busy" } | null>(null);
  // After a SAFE browser action executes, offer to trust it (scoped promote).
  const [promote, setPromote] = useState<{ domain: string; actionClass: string } | null>(null);

  // Approve, then — for a gated browser action — execute it via /browser/proceed.
  // The backend re-checks every safety gate; we just surface the honest outcome.
  // `edits` (Edit-then-run) flows straight through to the existing approve(id, edits).
  const handleApprove = async (item: ApprovalItem, edits?: { body?: string }) => {
    await pending.approve(item.id, edits);
    const target = trustTarget(item);
    if (!browserPayload(item)) {
      toast(edits ? "Edited and approved" : "Approval sent", { type: "success" });
      return;
    }
    setProceedMsg({ text: "Executing the approved browser action", tone: "busy" });
    const r = await pending.proceedBrowser(item.id);
    setProceedMsg(
      r.ok
        ? { text: `Browser action executed (${r.status}). Receipt saved.`, tone: "good" }
        : { text: `Browser action did not execute (${r.status})${r.detail ? `. ${r.detail}` : ""}.`, tone: "neutral" }
    );
    // Only offer to trust SAFE, reversible classes that executed successfully.
    // Forbidden classes (payment/login/credential/download/upload/destructive)
    // are filtered by isRuleable AND hard-refused by the backend.
    if (r.ok && target && trust.isRuleable(target.actionClass)) {
      setPromote(target);
    }
  };

  // Reject-with-feedback for autonomy. If the user wrote a note, persist it via
  // the note-capable /approvals/{id}/deny route (same store, same id); otherwise
  // fall back to the native skip. We optimistically drop the row either way.
  const handleReject = async (item: ApprovalItem, note: string) => {
    const trimmed = note.trim();
    if (trimmed) {
      const ok = await denyWithFeedback(item.id, trimmed);
      await pending.skip(item.id); // clears the row + resolves if the note route raced/missed
      toast(ok ? "Rejected — feedback saved" : "Rejected");
    } else {
      await pending.skip(item.id);
      toast("Kept on hold");
    }
  };

  const items: Combined[] = [
    ...(pending.approvals ?? []).map((raw) => ({ kind: "autonomy" as const, raw })),
    ...(bridge.approvals ?? []).map((raw) => ({ kind: "bridge" as const, raw })),
  ];

  // Only a genuine SERVER error (HTTP 5xx) warrants the alarming banner. Every
  // other state — offline, backend not running (network "Failed to fetch"),
  // signed-out, endpoint-missing — is benign and shows the calm "All clear"
  // empty state. Whitelisting 5xx is more robust than blacklisting known benign
  // strings, since the network-failure message varies by platform.
  const isServerError = (e: string | null) => !!e && /^http-5\d\d$/.test(e);
  const realError = isServerError(pending.error) || isServerError(bridge.error);

  return (
    <div style={{ flex: 1, overflowY: "auto", padding: "32px 40px 64px" }}>
      <div style={{ maxWidth: "var(--content-narrow)", margin: "0 auto" }}>
        <header style={{ marginBottom: 24, display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16 }}>
          <div>
            <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 34, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>
              Approvals
              {items.length > 0 && (
                <span style={{ marginLeft: 14, fontSize: 15, color: "var(--approval-ink-2)", fontFamily: "var(--font-mono)", verticalAlign: "middle" }}>{items.length} waiting</span>
              )}
            </h1>
            <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "8px 0 0", fontFamily: "var(--font-ui)" }}>
              The moments Vance pauses for you. Approve the risk, or keep it held.
            </p>
          </div>
          <button onClick={() => { void pending.refresh(); void bridge.refresh(); }} data-tip="Refresh the queue" className="v-btn v-btn--ghost v-btn--sm v-tip v-focus">Refresh</button>
        </header>

        {proceedMsg && <ProceedNote note={proceedMsg} onDismiss={() => setProceedMsg(null)} />}

        {promote && (
          <TrustPromote
            domain={promote.domain} actionClass={promote.actionClass} mode={mode}
            onTrust={async () => {
              const res = await trust.addRule(promote.domain, promote.actionClass);
              if (res.ok) toast(`Trusted on ${promote.domain}`, { type: "success" });
              setProceedMsg(res.ok
                ? { text: `Trusted “${promote.actionClass}” on ${promote.domain}. Vance won't ask again for that safe action there.`, tone: "good" }
                : { text: "Couldn't save that trust rule just now. Give it a moment and try again.", tone: "neutral" });
              setPromote(null);
            }}
            onDismiss={() => setPromote(null)}
          />
        )}

        {realError ? (
          <div style={{ padding: "12px 16px", background: "color-mix(in srgb, var(--error) 6%, var(--surface))", border: "0.5px solid color-mix(in srgb, var(--error) 38%, transparent)", borderRadius: "var(--r-control)", color: "var(--ink-2)", fontSize: 13, marginBottom: 16, fontFamily: "var(--font-ui)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span>Vance hit a snag loading approvals. Give it a moment and retry.</span>
            <button onClick={() => { void pending.refresh(); void bridge.refresh(); }} className="v-btn v-btn--ghost v-btn--sm v-focus">Retry</button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState />
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 14 }}>
            {items.map((it, idx) => it.kind === "autonomy" ? (
              <AutonomyCard
                key={`a-${it.raw.id}`} item={it.raw} copy={approvalCopyFor(it.raw)} index={idx}
                soleItem={items.length === 1}
                onApprove={(edits) => void handleApprove(it.raw, edits)}
                onReject={(note) => void handleReject(it.raw, note)}
              />
            ) : (
              <BridgeCard
                key={`b-${it.raw.approvalId}`} item={it.raw} index={idx}
                soleItem={items.length === 1}
                onApprove={() => { void bridge.resolve(it.raw.approvalId, true); toast("Approval sent", { type: "success" }); }}
                onReject={(reason) => { void bridge.resolve(it.raw.approvalId, false, reason.trim() || "denied"); toast(reason.trim() ? "Rejected — feedback saved" : "Denied"); }}
              />
            ))}
          </ul>
        )}

        <TrustRulesSection rules={trust.rules} onRevoke={(id) => { void trust.revokeRule(id); toast("Trust removed"); }} mode={mode} />

        <p style={{ fontSize: 12, color: "var(--ink-4)", textAlign: "center", marginTop: 28, fontFamily: "var(--font-ui)" }}>
          Spending approvals arrive in a later release.
        </p>
      </div>
    </div>
  );
}

/* ── proceed / outcome note ──────────────────────────────────────────────── */

function ProceedNote({ note, onDismiss }: { note: { text: string; tone: "good" | "neutral" | "busy" }; onDismiss: () => void }) {
  const accent = note.tone === "good" ? "var(--success)" : note.tone === "busy" ? "var(--approval)" : "var(--ink-4)";
  return (
    <div style={{
      padding: "12px 15px", marginBottom: 16, borderRadius: "var(--r-control)",
      border: `0.5px solid color-mix(in srgb, ${accent} 36%, transparent)`, background: `color-mix(in srgb, ${accent} 6%, var(--surface))`,
      color: "var(--ink-2)", fontSize: 13, fontFamily: "var(--font-ui)",
      display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
    }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        {note.tone === "busy"
          ? <span className="v-breath" style={{ width: 7, height: 7, borderRadius: "50%", background: accent }} />
          : <span style={{ width: 7, height: 7, borderRadius: "50%", background: accent }} />}
        {note.text}
      </span>
      <button onClick={onDismiss} className="v-icon-btn sm v-focus" aria-label="Dismiss">
        <span className="v-icon-glyph"><CloseGlyph /></span>
      </button>
    </div>
  );
}

/* ── "trust this action" promote (scoped, safe classes only) ─────────────── */

function TrustPromote({ domain, actionClass, mode, onTrust, onDismiss }: {
  domain: string; actionClass: string; mode: string;
  onTrust: () => void; onDismiss: () => void;
}) {
  const explain = mode === "simple"
    ? `Vance will do “${actionClass}” on ${domain} without asking again. It still asks for anything risky, and never for payments or logins.`
    : `Creates a scoped standing rule (domain=${domain}, class=${actionClass}). Auto-proceeds ONLY this exact safe class on this exact domain; payment/login/credential/download/upload/destructive are never rule-able.`;
  return (
    <div className="v-approval v-rise-sm" style={{ padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span className="v-approval-badge"><span className="v-approval-dot" />Trust</span>
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--approval-ink-2)", fontWeight: 500 }}>
          Trust “{actionClass}” on {domain}?
        </span>
      </div>
      <p style={{ margin: 0, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--approval-ink)", lineHeight: 1.6, maxWidth: "62ch" }}>{explain}</p>
      <ActionRow>
        <ApprovalPrimary onClick={onTrust}>Trust on {domain}</ApprovalPrimary>
        <ApprovalGhost onClick={onDismiss}>Keep asking</ApprovalGhost>
      </ActionRow>
    </div>
  );
}

function TrustRulesSection({ rules, onRevoke, mode }: {
  rules: TrustRule[]; onRevoke: (id: string) => void; mode: string;
}) {
  const active = rules.filter((r) => r.active);
  if (active.length === 0) return null;
  return (
    <section style={{ marginTop: 32 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 8 }}>
        <span className="v-section-label">Trusted actions</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>{active.length}</span>
      </div>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-3)", margin: "0 0 12px", maxWidth: "62ch", lineHeight: 1.6 }}>
        {mode === "simple"
          ? "Safe actions Vance can do without asking again. Revoke any time."
          : "Scoped standing rules (domain + safe class only). Payment/login/credential/destructive are never here."}
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {active.map((r) => (
          <li key={r.id} className="v-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "11px 14px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 9, minWidth: 0 }}>
              <span className="v-approval-dot" style={{ flexShrink: 0 }} />
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {r.action_class} · {r.domain}
                {r.max_uses != null && <span style={{ color: "var(--ink-3)" }}>{` · ${r.uses}/${r.max_uses} uses`}</span>}
              </span>
            </span>
            <button onClick={() => onRevoke(r.id)} data-tip="Remove this trusted action" className="v-btn v-btn--subtle v-btn--sm v-tip v-focus" style={{ flexShrink: 0 }}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="v-empty v-rise" style={{ padding: "76px 24px", gap: 18 }}>
      <div className="vance-breath" style={{
        width: 68, height: 68, borderRadius: "50%",
        background: "var(--success-bg)", border: "0.5px solid color-mix(in srgb, var(--success) 24%, transparent)",
        display: "flex", alignItems: "center", justifyContent: "center", color: "var(--success)",
      }}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 32, color: "var(--ink)", margin: 0, letterSpacing: "-0.01em" }}>All clear</h2>
      <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: 0, maxWidth: "44ch", lineHeight: 1.6 }}>
        Nothing is waiting on you. Vance keeps working inside the permissions you've already given it, and pauses here the moment something needs your call.
      </p>
    </div>
  );
}

/* ── action-preview card (severity / what / where / why) ─────────────────── */

function PreviewCard({ tier, actionType, summary, destination, dataInvolved, why }: {
  tier: Tier; actionType: string; summary: string;
  destination?: string | null; dataInvolved?: string | null; why: string;
}) {
  const where = dataInvolved || destination;
  return (
    <div style={{
      marginTop: 12, padding: "12px 16px", borderRadius: "var(--r-control)",
      background: "color-mix(in srgb, var(--approval) 5%, var(--surface))",
      border: "0.5px solid var(--approval-border)",
      display: "flex", flexDirection: "column", gap: 9,
    }}>
      <PreviewRow label="Will do">
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--approval-ink-2)", letterSpacing: "0.02em" }}>
          {actionType.replace(/_/g, " ")}
        </span>
        {summary && <span style={{ color: "var(--approval-ink-2)" }}>: {summary}</span>}
      </PreviewRow>
      {where && (
        <PreviewRow label={dataInvolved ? "Data" : "Where"}>
          <span style={{ color: "var(--approval-ink-2)", wordBreak: "break-word" }}>{where}</span>
        </PreviewRow>
      )}
      <PreviewRow label="Why ask">
        <span style={{ color: "var(--approval-ink)" }}>{why}</span>
      </PreviewRow>
      {tier === "blocked" && (
        <p style={{ margin: "2px 0 0", fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--approval-ink)", lineHeight: 1.5 }}>
          Vance still refuses any step it cannot complete safely, even with your approval.
        </p>
      )}
    </div>
  );
}

function PreviewRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "62px 1fr", gap: 10, alignItems: "baseline" }}>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--approval-ink)", opacity: 0.75 }}>{label}</span>
      <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, lineHeight: 1.6 }}>{children}</span>
    </div>
  );
}

// Small ochre tier badge used inside the card header.
function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span className="v-approval-badge">
      <span className="v-approval-dot" />{tierLabel(tier)}
    </span>
  );
}

/* ── approval cards (the warm trust surfaces) ────────────────────────────── */

function AutonomyCard({ item, copy, index, soleItem, onApprove, onReject }: {
  item: ApprovalItem; copy?: ApprovalCopy | null; index: number; soleItem: boolean;
  onApprove: (edits?: { body?: string }) => void; onReject: (note: string) => void;
}) {
  const p = nativePayload(item);
  const created = new Date(item.created_at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const tier = tierOf(p.risk_level);
  const risk = copy?.risk ?? autonomyRisk(item);
  const actionType = p.action_type ?? item.kind;
  const summary = copy?.body ?? p.summary ?? "";
  const why = p.reason || whyApprovalNeeded(tier, actionType);
  // Edit-then-run is honest ONLY when the approval declares editable fields and a
  // text-shaped one ("body") with a current value to edit. The native pending
  // shape does not surface these yet, so the verb stays hidden until it does.
  const editableBody = editableBodyValue(p);

  const [mode, setMode] = useState<"idle" | "edit" | "reject">("idle");
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState(editableBody ?? "");
  const ref = useRef<HTMLLIElement>(null);

  const reset = () => { setMode("idle"); setNote(""); setDraft(editableBody ?? ""); };

  useShortcuts(ref, soleItem, mode, {
    onApprove: () => onApprove(),
    onEdit: editableBody != null ? () => setMode("edit") : undefined,
    onReject: () => setMode("reject"),
    onEscape: reset,
  });

  return (
    <li ref={ref} tabIndex={-1} className="v-approval v-rise-sm v-focus" style={{ padding: "16px 20px", animationDelay: `${Math.min(index, 6) * 40}ms` }}>
      <CardHeader
        badge={copy ? <span className="v-approval-badge"><span className="v-approval-dot" />{copy.source}</span> : <TierBadge tier={tier} />}
        title={copy?.title ?? approvalCardTitle(item, p)}
        time={created}
      />
      <RiskLine tone={tier === "low" ? "low" : "elevated"}>{risk}</RiskLine>
      <PreviewCard
        tier={tier} actionType={actionType} summary={summary}
        destination={p.destination ?? p.domain} dataInvolved={p.data_involved} why={why}
      />

      {mode === "edit" && editableBody != null ? (
        <EditPanel
          value={draft} onChange={setDraft}
          onRun={() => { onApprove({ body: draft }); reset(); }}
          onCancel={reset}
        />
      ) : mode === "reject" ? (
        <RejectPanel
          value={note} onChange={setNote}
          onReject={() => { onReject(note); reset(); }}
          onCancel={reset}
        />
      ) : (
        <ActionRow>
          <ApprovalPrimary onClick={() => onApprove()}>{copy?.approveLabel ?? "Approve"}<Kbd>A</Kbd></ApprovalPrimary>
          {editableBody != null && (
            <ApprovalGhost onClick={() => setMode("edit")}>Edit then run<Kbd>E</Kbd></ApprovalGhost>
          )}
          <ApprovalGhost onClick={() => setMode("reject")}>{copy?.denyLabel ?? "Reject"}<Kbd>D</Kbd></ApprovalGhost>
        </ActionRow>
      )}
    </li>
  );
}

function BridgeCard({ item, index, soleItem, onApprove, onReject }: {
  item: BridgeApprovalItem; index: number; soleItem: boolean;
  onApprove: () => void; onReject: (reason: string) => void;
}) {
  const [mode, setMode] = useState<"idle" | "reject">("idle");
  const [reason, setReason] = useState("");
  const tier = tierOf(item.risk);
  const age = Math.max(0, Math.round(item.ageSeconds));
  const ref = useRef<HTMLLIElement>(null);
  const reset = () => { setMode("idle"); setReason(""); };

  useShortcuts(ref, soleItem, mode, {
    onApprove,
    onReject: () => setMode("reject"),
    onEscape: reset,
  });

  return (
    <li ref={ref} tabIndex={-1} className="v-approval v-rise-sm v-focus" style={{ padding: "16px 20px", animationDelay: `${Math.min(index, 6) * 40}ms` }}>
      <CardHeader badge={<TierBadge tier={tier} />} title={item.toolName} time={`age ${age}s`} source="OpenClaw bridge" />
      <RiskLine tone={tier === "low" ? "low" : "elevated"}>
        {tier !== "low" ? "Elevated risk. " : "Risk "}
        <span style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.04em" }}>{item.risk}</span>
        {". Auto-denies after 180s if you don't decide."}
      </RiskLine>
      <PreviewCard
        tier={tier} actionType={item.toolName}
        summary="Runs through the OpenClaw bridge on your behalf."
        why={whyApprovalNeeded(tier, item.toolName)}
      />

      {mode === "reject" ? (
        <RejectPanel
          value={reason} onChange={setReason}
          onReject={() => { onReject(reason); reset(); }}
          onCancel={reset}
        />
      ) : (
        <ActionRow>
          <ApprovalPrimary onClick={onApprove}>Approve<Kbd>A</Kbd></ApprovalPrimary>
          <ApprovalGhost onClick={() => setMode("reject")}>Reject<Kbd>D</Kbd></ApprovalGhost>
        </ActionRow>
      )}
    </li>
  );
}

/* ── inline edit + reject panels ─────────────────────────────────────────── */

function EditPanel({ value, onChange, onRun, onCancel }: {
  value: string; onChange: (v: string) => void; onRun: () => void; onCancel: () => void;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <PanelLabel>Edit the proposed text, then run</PanelLabel>
      <textarea
        autoFocus value={value} onChange={(e) => onChange(e.target.value)} rows={4}
        className="v-focus" style={panelTextareaStyle}
      />
      <ActionRow>
        <ApprovalPrimary onClick={onRun}>Run edited</ApprovalPrimary>
        <PlainGhost onClick={onCancel}>Cancel</PlainGhost>
      </ActionRow>
    </div>
  );
}

function RejectPanel({ value, onChange, onReject, onCancel }: {
  value: string; onChange: (v: string) => void; onReject: () => void; onCancel: () => void;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <PanelLabel>Why reject? Optional, and it helps Vance learn.</PanelLabel>
      <textarea
        autoFocus value={value} onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. wrong account, not now…" rows={2}
        className="v-focus" style={panelTextareaStyle}
      />
      <ActionRow>
        <ApprovalGhost onClick={onReject}>Reject{value.trim() ? " with note" : ""}</ApprovalGhost>
        <PlainGhost onClick={onCancel}>Cancel</PlainGhost>
      </ActionRow>
    </div>
  );
}

const panelTextareaStyle: CSSProperties = {
  width: "100%", resize: "vertical", boxSizing: "border-box",
  fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", lineHeight: 1.5,
  background: "var(--surface)", border: "0.5px solid var(--approval-border)",
  borderRadius: "var(--r-control)", padding: "9px 11px", outline: "none",
};

function PanelLabel({ children }: { children: ReactNode }) {
  return (
    <label style={{ display: "block", fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--approval-ink)", marginBottom: 6 }}>
      {children}
    </label>
  );
}

/* ── keyboard shortcuts (A / E / D, Esc) ─────────────────────────────────── */

interface ShortcutHandlers {
  onApprove: () => void;
  onEdit?: () => void;
  onReject: () => void;
  onEscape: () => void;
}

// A/E/D fire when this card is focused, or when it is the sole item in the queue
// (so a single pending approval is keyboard-driveable without tabbing to it).
// Shortcuts are suppressed while an inline panel is open (so typing a note never
// triggers a verb) — only Esc remains, to back out.
function useShortcuts(
  ref: RefObject<HTMLElement | null>,
  soleItem: boolean,
  mode: string,
  handlers: ShortcutHandlers,
) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mode !== "idle") { e.preventDefault(); handlers.onEscape(); return; }
      if (mode !== "idle") return; // panel open: don't intercept typing
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || t?.isContentEditable) return;
      const el = ref.current;
      const focused = !!el && (document.activeElement === el || el.contains(document.activeElement));
      if (!focused && !soleItem) return;
      const k = e.key.toLowerCase();
      if (k === "a") { e.preventDefault(); handlers.onApprove(); }
      else if (k === "e" && handlers.onEdit) { e.preventDefault(); handlers.onEdit(); }
      else if (k === "d") { e.preventDefault(); handlers.onReject(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref, soleItem, mode, handlers]);
}

/* ── editable-field detection (Edit-then-run gating) ─────────────────────── */

// Returns the current editable "body" value when the approval honestly exposes
// it, else null. We require BOTH an editable_fields list naming "body" AND a
// string value in proposed_payload, so the editor only appears when there is
// something real to edit and the edit will travel through approve(id, {body}).
function editableBodyValue(p: NativePayload): string | null {
  const fields = p.editable_fields;
  if (!Array.isArray(fields) || !fields.includes("body")) return null;
  const pp = p.proposed_payload;
  const body = pp && typeof pp.body === "string" ? pp.body : null;
  return body;
}

/* ── shared trust-surface primitives ─────────────────────────────────────── */

function CardHeader({ badge, title, time, source }: { badge: ReactNode; title: string; time: string; source?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
      {badge}
      {source && <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--approval-ink)", opacity: 0.7 }}>{source}</span>}
      <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--approval-ink-2)", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
      <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--approval-ink)", opacity: 0.7, whiteSpace: "nowrap" }}>{time}</span>
    </div>
  );
}

function RiskLine({ children, tone }: { children: ReactNode; tone: "low" | "elevated" }) {
  return (
    <div style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
      <span aria-hidden style={{
        marginTop: 4, width: 5, height: 5, borderRadius: "50%", flexShrink: 0,
        background: tone === "elevated" ? "var(--approval-ink-2)" : "var(--approval)",
        boxShadow: tone === "elevated" ? "0 0 0 3px color-mix(in srgb, var(--approval) 20%, transparent)" : "none",
      }} />
      <p style={{ margin: 0, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--approval-ink-2)", lineHeight: 1.6, maxWidth: "62ch" }}>
        {children}
      </p>
    </div>
  );
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", gap: 8, marginTop: 14, alignItems: "center", flexWrap: "wrap" }}>{children}</div>;
}

// A tiny keycap hint that rides inside a verb button. Pure affordance.
function Kbd({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden style={{
      marginLeft: 7, fontFamily: "var(--font-mono)", fontSize: 9.5, lineHeight: 1,
      padding: "2px 4px", borderRadius: 4, opacity: 0.62,
      border: "0.5px solid currentColor",
    }}>{children}</span>
  );
}

// Approve — the weighted, solid-ochre primary. The one warm CTA in the app.
function ApprovalPrimary({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="v-btn v-btn--approval v-focus">
      {children}
    </button>
  );
}

// Edit / Reject — the ochre-outline counterpart to the solid approve.
function ApprovalGhost({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="v-btn v-btn--approval-ghost v-focus">
      {children}
    </button>
  );
}

// A quieter, monochrome tertiary for verbs like "Cancel" so the ochre weight
// stays on the two real choices.
function PlainGhost({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="v-btn v-btn--subtle v-focus">
      {children}
    </button>
  );
}

function CloseGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
