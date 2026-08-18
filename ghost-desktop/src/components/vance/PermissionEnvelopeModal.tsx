/**
 * PermissionEnvelopeModal — opens at task start. Three-column editorial layout:
 * scopes | limits | rules. Approve / Edit / Deny actions.
 *
 * The envelope is editable in-place; "Edit" submits whatever the user has
 * mutated, "Approve" submits the original, "Deny" submits a denial with an
 * optional reason.
 */

import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type {
  Envelope,
  EnvelopeApprovalMode,
  EnvelopeDecision,
  EnvelopeExternalActionPolicy,
  EnvelopeMemoryPolicy,
} from "../../hooks/usePermissionEnvelope";

interface Props {
  open: boolean;
  envelope: Envelope;
  onDecide: (d: EnvelopeDecision) => void;
  onClose: () => void;
}

const APPROVAL_MODES: { id: EnvelopeApprovalMode; label: string; sub: string }[] = [
  { id: "strict",                    label: "Strict",       sub: "Ask before every action" },
  { id: "scoped_autonomy",           label: "Scoped",       sub: "Free within these caps" },
  { id: "full_autonomy_with_caps",   label: "Full · capped", sub: "Autonomous up to caps" },
];

const MEMORY_MODES: { id: EnvelopeMemoryPolicy; label: string }[] = [
  { id: "read_only",     label: "Read only" },
  { id: "propose_writes", label: "Propose writes" },
  { id: "auto_save",     label: "Auto-save" },
];

const EXTERNAL_MODES: { id: EnvelopeExternalActionPolicy; label: string }[] = [
  { id: "ask_each",          label: "Ask each" },
  { id: "ask_external",      label: "Ask externals" },
  { id: "free_within_caps",  label: "Free within caps" },
];

export function PermissionEnvelopeModal({ open, envelope, onDecide, onClose }: Props): ReactElement | null {
  const [draft, setDraft] = useState<Envelope>(envelope);
  const [denyReason, setDenyReason] = useState<string>("");
  const [denyOpen, setDenyOpen] = useState<boolean>(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(envelope);

  useEffect(() => { setDraft(envelope); setDenyOpen(false); setDenyReason(""); }, [envelope, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const approve = () => {
    if (dirty) onDecide({ kind: "edit", envelope: draft });
    else onDecide({ kind: "approve" });
  };
  const edit = () => onDecide({ kind: "edit", envelope: draft });
  const deny = () => onDecide({ kind: "deny", reason: denyReason.trim() || undefined });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Permission envelope"
      style={{
        position: "fixed", inset: 0, zIndex: 200,
        background: "rgba(17,17,16,0.34)",
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: 40,
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        style={{
          width: "min(1080px, 100%)",
          maxHeight: "calc(100vh - 80px)",
          background: "var(--surface)",
          border: "0.5px solid var(--border-2)",
          borderRadius: 12,
          boxShadow: "0 24px 64px rgba(0,0,0,0.18)",
          display: "flex", flexDirection: "column", overflow: "hidden",
        }}
      >
        {/* Header — editorial */}
        <header style={{ padding: "28px 36px 22px", borderBottom: "0.5px solid var(--border)" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
            Permission envelope · awaiting your decision
          </div>
          <h2 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 30, lineHeight: 1.15,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.01em",
          }}>
            {draft.taskSummary}
          </h2>
        </header>

        {/* Three columns */}
        <div style={{ flex: 1, overflowY: "auto", padding: "24px 36px", display: "grid", gridTemplateColumns: "1fr 0.7fr 1fr", gap: 32 }}>
          {/* Col 1 — Scopes */}
          <section>
            <SectionTitle>Scopes</SectionTitle>
            <SubLabel>Allowed</SubLabel>
            <ChipList
              items={draft.allowedScopes}
              tone="allowed"
              onRemove={(idx) =>
                setDraft({ ...draft, allowedScopes: draft.allowedScopes.filter((_, i) => i !== idx) })
              }
              onAdd={(v) => setDraft({ ...draft, allowedScopes: [...draft.allowedScopes, v] })}
            />
            <SubLabel style={{ marginTop: 18 }}>Denied</SubLabel>
            <ChipList
              items={draft.deniedScopes}
              tone="denied"
              onRemove={(idx) =>
                setDraft({ ...draft, deniedScopes: draft.deniedScopes.filter((_, i) => i !== idx) })
              }
              onAdd={(v) => setDraft({ ...draft, deniedScopes: [...draft.deniedScopes, v] })}
            />
          </section>

          {/* Col 2 — Limits */}
          <section>
            <SectionTitle>Limits</SectionTitle>
            <SubLabel>Budget</SubLabel>
            <NumericField
              prefix="$"
              value={draft.budgetUSD}
              onChange={(n) => setDraft({ ...draft, budgetUSD: n })}
              step={0.5}
              min={0}
              suffix="USD hard cap"
            />
            <SubLabel style={{ marginTop: 18 }}>Duration</SubLabel>
            <NumericField
              value={draft.durationMinutes}
              onChange={(n) => setDraft({ ...draft, durationMinutes: n })}
              step={5}
              min={1}
              suffix="minutes"
            />
            <SubLabel style={{ marginTop: 18 }}>Autonomy</SubLabel>
            <Segmented
              options={APPROVAL_MODES.map((m) => ({ id: m.id, label: m.label, sub: m.sub }))}
              value={draft.approvalMode}
              onChange={(id) => setDraft({ ...draft, approvalMode: id as EnvelopeApprovalMode })}
            />
          </section>

          {/* Col 3 — Rules */}
          <section>
            <SectionTitle>Rules</SectionTitle>
            <SubLabel>Memory policy</SubLabel>
            <Segmented
              options={MEMORY_MODES}
              value={draft.memoryPolicy}
              onChange={(id) => setDraft({ ...draft, memoryPolicy: id as EnvelopeMemoryPolicy })}
            />
            <SubLabel style={{ marginTop: 18 }}>External actions</SubLabel>
            <Segmented
              options={EXTERNAL_MODES}
              value={draft.externalActionPolicy}
              onChange={(id) => setDraft({ ...draft, externalActionPolicy: id as EnvelopeExternalActionPolicy })}
            />
            <SubLabel style={{ marginTop: 18 }}>Refusal rules</SubLabel>
            <RefusalList
              items={draft.refusalRules}
              onChange={(next) => setDraft({ ...draft, refusalRules: next })}
            />
          </section>
        </div>

        {/* Deny reason — appears inline above actions */}
        {denyOpen && (
          <div style={{ padding: "12px 36px 0", borderTop: "0.5px solid var(--border)" }}>
            <SubLabel>Deny reason (optional)</SubLabel>
            <input
              autoFocus
              value={denyReason}
              onChange={(e) => setDenyReason(e.target.value)}
              placeholder="Out of scope for this task."
              style={{
                width: "100%", height: 32, padding: "0 10px", marginTop: 4,
                background: "var(--bg-3)", border: "0.5px solid var(--border-2)",
                borderRadius: 6, color: "var(--ink)",
                fontFamily: "var(--font-ui)", fontSize: 13,
              }}
            />
          </div>
        )}

        {/* Actions */}
        <footer
          style={{
            display: "flex", justifyContent: "space-between", alignItems: "center",
            padding: "16px 36px", borderTop: "0.5px solid var(--border)",
            background: "var(--bg-3)",
          }}
        >
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, letterSpacing: "0.06em", color: "var(--ink-3)" }}>
            {dirty ? "Modified — approve will submit your edits." : "Unmodified — approve as proposed."}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            {denyOpen ? (
              <>
                <ChromeButton onClick={() => setDenyOpen(false)}>Cancel</ChromeButton>
                <ChromeButton onClick={deny} variant="deny">Confirm deny</ChromeButton>
              </>
            ) : (
              <>
                <ChromeButton onClick={() => setDenyOpen(true)} variant="ghost">Deny</ChromeButton>
                <ChromeButton onClick={edit} variant="ghost" disabled={!dirty}>Save edits</ChromeButton>
                <ChromeButton onClick={approve} variant="primary">{dirty ? "Approve edited" : "Approve"}</ChromeButton>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/* ── Sub-components ────────────────────────────────────────────────── */

function SectionTitle({ children }: { children: string }) {
  return (
    <h3
      style={{
        fontFamily: "var(--font-mono)", fontSize: 10.5, letterSpacing: "0.14em",
        textTransform: "uppercase", color: "var(--ink-3)", margin: "0 0 14px",
        fontWeight: 500,
      }}
    >
      {children}
    </h3>
  );
}

function SubLabel({ children, style }: { children: string; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        fontFamily: "var(--font-ui)", fontSize: 11, color: "var(--ink-3)",
        marginBottom: 6, ...style,
      }}
    >
      {children}
    </div>
  );
}

function ChipList({
  items, tone, onRemove, onAdd,
}: {
  items: string[];
  tone: "allowed" | "denied";
  onRemove: (idx: number) => void;
  onAdd: (v: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const border = tone === "allowed" ? "var(--border-2)" : "var(--border-3)";
  const ink = tone === "allowed" ? "var(--ink)" : "var(--ink-2)";
  const bg = tone === "allowed" ? "var(--bg-3)" : "var(--bg-2)";
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {items.length === 0 && (
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
            None
          </span>
        )}
        {items.map((s, i) => (
          <span
            key={`${s}-${i}`}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              padding: "4px 8px 4px 10px",
              border: `0.5px solid ${border}`, borderRadius: 4,
              background: bg, color: ink,
              fontFamily: "var(--font-mono)", fontSize: 11.5,
              ...(tone === "denied" ? { textDecoration: "line-through", textDecorationColor: "var(--ink-3)" } : {}),
            }}
          >
            {s}
            <button
              onClick={() => onRemove(i)}
              aria-label={`Remove ${s}`}
              style={{
                width: 14, height: 14, padding: 0, marginLeft: 2,
                background: "transparent", border: "none", color: "var(--ink-3)",
                cursor: "pointer", lineHeight: 1, fontSize: 13,
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) { onAdd(draft.trim()); setDraft(""); }
          }}
          placeholder={tone === "allowed" ? "scope.add" : "scope.deny"}
          style={{
            flex: 1, height: 26, padding: "0 8px",
            background: "var(--surface)", border: "0.5px dashed var(--border-2)",
            borderRadius: 4, color: "var(--ink)",
            fontFamily: "var(--font-mono)", fontSize: 11,
          }}
        />
      </div>
    </div>
  );
}

function NumericField({
  value, onChange, prefix, suffix, step = 1, min = 0,
}: {
  value: number;
  onChange: (n: number) => void;
  prefix?: string;
  suffix?: string;
  step?: number;
  min?: number;
}) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
      {prefix && (
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 28, color: "var(--ink-3)" }}>
          {prefix}
        </span>
      )}
      <input
        type="number"
        step={step}
        min={min}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          onChange(Number.isFinite(n) ? n : 0);
        }}
        style={{
          width: 110,
          height: 38,
          padding: "0 10px",
          background: "var(--bg-3)",
          border: "0.5px solid var(--border-2)",
          borderRadius: 6,
          fontFamily: "var(--font-display)",
          fontWeight: 300,
          fontSize: 28,
          color: "var(--ink)",
          letterSpacing: "-0.01em",
        }}
      />
      {suffix && (
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
          {suffix}
        </span>
      )}
    </div>
  );
}

function Segmented<T extends string>({
  options, value, onChange,
}: {
  options: { id: T; label: string; sub?: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      style={{
        display: "grid", gridAutoFlow: "column", gridAutoColumns: "1fr",
        gap: 0, border: "0.5px solid var(--border-2)", borderRadius: 6,
        overflow: "hidden", background: "var(--bg-3)",
      }}
    >
      {options.map((opt, i) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.id)}
            style={{
              padding: "8px 8px",
              background: active ? "var(--surface)" : "transparent",
              border: "none",
              borderLeft: i === 0 ? "none" : "0.5px solid var(--border-2)",
              color: active ? "var(--ink)" : "var(--ink-2)",
              fontFamily: "var(--font-ui)",
              fontSize: 12,
              fontWeight: active ? 500 : 400,
              cursor: "pointer",
              textAlign: "center",
              boxShadow: active ? "inset 0 0 0 0.5px var(--ink)" : "none",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 2,
            }}
          >
            <span>{opt.label}</span>
            {opt.sub && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.04em", color: "var(--ink-3)" }}>
                {opt.sub}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function RefusalList({
  items, onChange,
}: {
  items: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        {items.length === 0 && (
          <li style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
            None — Vance follows default refusal policy.
          </li>
        )}
        {items.map((s, i) => (
          <li key={`${s}-${i}`}
            style={{
              display: "flex", alignItems: "center", gap: 8,
              padding: "5px 8px",
              border: "0.5px solid var(--border)", borderRadius: 4,
              background: "var(--bg-3)",
            }}>
            <span style={{ width: 8, height: 1, background: "var(--ink-3)" }} aria-hidden />
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink)", flex: 1 }}>{s}</span>
            <button
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              aria-label={`Remove rule ${s}`}
              style={{
                width: 18, height: 18, padding: 0,
                background: "transparent", border: "none", color: "var(--ink-3)",
                cursor: "pointer", fontSize: 13,
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) { onChange([...items, draft.trim()]); setDraft(""); }
        }}
        placeholder="never purchase, never send email…"
        style={{
          marginTop: 6,
          width: "100%", height: 28, padding: "0 8px",
          background: "var(--surface)", border: "0.5px dashed var(--border-2)",
          borderRadius: 4, color: "var(--ink)",
          fontFamily: "var(--font-ui)", fontSize: 12,
        }}
      />
    </div>
  );
}

function ChromeButton({
  children, onClick, variant = "ghost", disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  variant?: "primary" | "ghost" | "deny";
  disabled?: boolean;
}) {
  const styles: Record<string, React.CSSProperties> = {
    primary: {
      background: "var(--ink)", color: "var(--bg)",
      border: "0.5px solid var(--ink)",
    },
    ghost: {
      background: "transparent", color: "var(--ink)",
      border: "0.5px solid var(--border-2)",
    },
    deny: {
      background: "transparent", color: "var(--ink)",
      border: "0.5px solid var(--ink)",
      boxShadow: "inset 0 0 0 0.5px var(--ink)",
    },
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        ...styles[variant],
        height: 32, padding: "0 14px", borderRadius: 6,
        fontFamily: "var(--font-ui)", fontSize: 12.5, fontWeight: 500,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {children}
    </button>
  );
}
