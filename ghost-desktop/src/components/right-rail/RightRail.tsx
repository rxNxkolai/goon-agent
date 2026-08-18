/**
 * Vance v3 — contextual right rail (Home).
 *
 * Calm Cockpit: the rail appears ONLY when there's something worth your
 * attention — a setup blocker, pending approvals, or active work. When there's
 * nothing, it renders nothing (no permanent stats, no empty strip). Real data
 * only; preserves the approve action.
 */
import { useMemo } from "react";
import { IconArrowRight, IconCheck } from "@tabler/icons-react";
import { usePendingApprovals, type ApprovalItem, type ApprovalKind } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals } from "../../hooks/useBridgeApprovals";
import { useTasksV2, type TaskState } from "../../hooks/useTasksV2";
import { useReadiness } from "../../hooks/useReadiness";
import { toast } from "../../lib/uiEvents";
import type { View } from "../../App";

interface Props { onNavigate: (view: View) => void }

const EXPANDED_W = 288;
const ACTIVE_SET: TaskState[] = ["pending", "running", "waiting_input", "waiting_approval", "blocked"];

export function RightRail({ onNavigate }: Props) {
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();
  const { tasks } = useTasksV2();
  const { readiness } = useReadiness();

  const approvalCount = (pending.approvals?.length ?? 0) + (bridge.approvals?.length ?? 0);
  const activeTasks = useMemo(() => tasks.filter((t) => ACTIVE_SET.includes(t.state)), [tasks]);
  const coreBlocked = readiness?.core_blocked ?? [];

  // Resolve the actual next step inline instead of a vague "open Trust" runaround.
  // The dominant blocker for a new user is the model key, so when that is the
  // (or a) blocker we name it and send them straight to Settings. Otherwise we
  // fall back to a clear "finish setup in Trust" with the real count.
  const items = readiness?.items ?? [];
  const modelKeyMissing = items.some((i) => i.key === "model_key" && i.status !== "ready");
  const nextStep = modelKeyMissing
    ? {
        title: "Add a model key to run real tasks",
        sub: "Opening apps works now. A key unlocks web tasks.",
        cta: "Add a model key",
        view: "settings" as View,
      }
    : {
        title: `Finish setup: ${coreBlocked.length} core item${coreBlocked.length === 1 ? "" : "s"}`,
        sub: "A couple of steps left before real tasks run.",
        cta: "Open Trust",
        view: "trust" as View,
      };

  const hasContent = approvalCount > 0 || activeTasks.length > 0 || coreBlocked.length > 0;
  if (!hasContent) return null;   // contextual — nothing useful → no rail

  return (
    <aside
      className="v-right-rail"
      style={{
        position: "relative", zIndex: 3, width: EXPANDED_W, minWidth: EXPANDED_W,
        background: "var(--bg-2)", borderLeft: "0.5px solid var(--border)",
        flexShrink: 0, display: "flex", flexDirection: "column", height: "100%",
        animation: "ghostFadeIn 200ms ease-out both",
      }}
    >
      <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 22, overflowY: "auto", flex: 1 }}>
        {/* Setup blocker: the actual next step stated inline, with a direct
            button to the page that fixes it (Settings for a model key). */}
        {coreBlocked.length > 0 && (
          <section>
            <RailLabel label="Needs setup" onClick={() => onNavigate(nextStep.view)} />
            <div className="v-card" style={{ padding: "12px 14px" }}>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>
                {nextStep.title}
              </div>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-3)", marginTop: 3, lineHeight: 1.5 }}>
                {nextStep.sub}
              </div>
              <button
                onClick={() => onNavigate(nextStep.view)}
                className="v-btn v-btn--primary v-btn--sm v-btn--block v-focus"
                style={{ marginTop: 10 }}
              >
                {nextStep.cta}
                <span className="v-btn-icon"><IconArrowRight size={13} stroke={1.8} /></span>
              </button>
            </div>
          </section>
        )}

        {/* Approvals */}
        {approvalCount > 0 && (
          <section>
            <RailLabel label="Approvals" badge={approvalCount} onClick={() => onNavigate("approvals")} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {pending.approvals?.slice(0, 3).map((a) => (
                <ApprovalMiniCard key={a.id} title={approvalTitle(a)} sub={approvalKindLabel(a.kind)} onApprove={() => void pending.approve(a.id)} />
              ))}
              {bridge.approvals?.slice(0, 3).map((a) => (
                <ApprovalMiniCard key={a.approvalId} title={a.toolName} sub={`risk ${a.risk}`} onApprove={() => void bridge.resolve(a.approvalId, true)} />
              ))}
              {approvalCount > 6 && (
                <button onClick={() => onNavigate("approvals")} className="v-btn v-btn--ghost v-btn--sm v-btn--block" style={{ marginTop: 4 }}>
                  See all {approvalCount}
                  <span className="v-btn-icon"><IconArrowRight size={13} stroke={1.8} /></span>
                </button>
              )}
            </div>
          </section>
        )}

        {/* Active work */}
        {activeTasks.length > 0 && (
          <section>
            <RailLabel label="In progress" badge={activeTasks.length} onClick={() => onNavigate("tasks")} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {activeTasks.slice(0, 4).map((t) => {
                const awaitingApproval = t.state === "waiting_approval";
                return (
                  <button key={t.id} onClick={() => onNavigate("tasks")} className="v-card v-card-pressable" style={{ width: "100%", textAlign: "left", padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}>
                    {/* Ochre dot signals a real trust moment (awaiting approval);
                        ink dot is neutral running activity. */}
                    <span
                      aria-hidden
                      className="ghost-pulse"
                      style={{ width: 6, height: 6, borderRadius: "50%", background: awaitingApproval ? "var(--approval)" : "var(--ink)", flexShrink: 0 }}
                    />
                    <span style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span>
                    <span className="vance-dots" style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: awaitingApproval ? "var(--approval)" : "var(--ink-3)", letterSpacing: "0.04em" }}>{awaitingApproval ? "approval" : "running"}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}

/** Human label for an approval kind. Never the raw kind enum. */
function approvalKindLabel(kind: ApprovalKind): string {
  switch (kind) {
    case "archive_batch": return "Inbox cleanup";
    case "draft": return "Draft";
    default: return "Action";
  }
}

/**
 * A human title for an approval card. Prefers a real title from the payload,
 * then falls back to a plain-language label by kind. Never shows the raw
 * internal task id (e.g. "task_491").
 */
function approvalTitle(item: ApprovalItem): string {
  const p = item.payload as { title?: unknown; summary?: unknown } | null;
  const title = p && typeof p.title === "string" ? p.title.trim() : "";
  if (title) return title;
  const summary = p && typeof p.summary === "string" ? p.summary.trim() : "";
  if (summary) return summary;
  switch (item.kind) {
    case "archive_batch": return "Clean up your inbox";
    case "draft": return "A draft to review";
    default: return "An action to review";
  }
}

function RailLabel({ label, badge, onClick }: { label: string; badge?: number; onClick?: () => void }) {
  const inner = (
    <>
      <span className="v-section-label">{label}</span>
      {badge !== undefined && <span className="v-count-dot" style={{ background: "var(--ink)" }}>{badge}</span>}
    </>
  );
  if (onClick) {
    return (
      <button
        className="v-focus"
        onClick={onClick}
        style={{ display: "flex", alignItems: "center", gap: 8, background: "transparent", border: "none", padding: "0 0 10px", cursor: "pointer", width: "100%", textAlign: "left", color: "var(--ink-3)", transition: "color 140ms ease" }}
        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--ink)"; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--ink-3)"; }}
      >
        {inner}
      </button>
    );
  }
  return <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 10 }}>{inner}</div>;
}

function ApprovalMiniCard({ title, sub, onApprove }: { title: string; sub: string; onApprove: () => void }) {
  return (
    <div className="v-approval" style={{ padding: "11px 12px" }}>
      <span className="v-approval-badge" style={{ marginBottom: 8 }}>
        <span className="v-approval-dot" />
        Needs approval
      </span>
      <div style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--approval-ink-2)", fontWeight: 500, marginTop: 2 }}>{title}</div>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--approval-ink)", marginTop: 2, letterSpacing: "0.02em" }}>{sub}</div>
      <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
        <button
          className="v-btn v-btn--approval v-btn--sm v-focus"
          onClick={() => { onApprove(); toast("Approved", { type: "success" }); }}
        >
          Approve
          <span className="v-btn-icon"><IconCheck size={13} stroke={2} /></span>
        </button>
        <button
          className="v-btn v-btn--approval-ghost v-btn--sm v-focus"
          onClick={() => window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "approvals" } }))}
        >
          Review
        </button>
      </div>
    </div>
  );
}
