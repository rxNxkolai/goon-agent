/**
 * VanceQuestion - a Claude-Code-style in-app question box.
 *
 * When Vance needs to clarify before acting, it asks here: a question with a
 * small set of options the user ticks (single-select or multi-select), plus an
 * always-available "type your own answer" field, and an optional "just chat
 * about it" escape hatch. Reusable across flows (agent designer today; chat
 * clarifications next).
 *
 * Returns the answer via onAnswer({ selected, text }). House style: no em dashes;
 * ochre is reserved for trust, so selection uses ink, not ochre.
 */

import { useState } from "react";
import type { CSSProperties } from "react";
import { IconCheck, IconArrowRight, IconMessage } from "@tabler/icons-react";

export type QuestionOption = {
  id: string;
  label: string;
  description?: string;
};

export function VanceQuestion({
  question,
  options,
  multiSelect = false,
  allowOther = true,
  otherPlaceholder = "Type your own answer",
  submitLabel = "Continue",
  onAnswer,
  onChat,
}: {
  question: string;
  options: QuestionOption[];
  multiSelect?: boolean;
  allowOther?: boolean;
  otherPlaceholder?: string;
  submitLabel?: string;
  onAnswer: (answer: { selected: string[]; text?: string }) => void;
  onChat?: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [otherText, setOtherText] = useState("");

  const toggle = (id: string) => {
    setSelected((prev) => {
      if (multiSelect) {
        return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      }
      return prev.includes(id) ? [] : [id];
    });
  };

  const text = otherText.trim();
  const canSubmit = selected.length > 0 || text.length > 0;

  const submit = () => {
    if (!canSubmit) return;
    onAnswer({ selected, text: text || undefined });
  };

  return (
    <div style={wrap} role="group" aria-label="Vance is asking">
      <div className="v-eyebrow" style={{ marginBottom: 8 }}>Vance asks</div>
      <p style={questionText}>{question}</p>

      <div style={{ display: "flex", flexDirection: "column", gap: 7, marginTop: 14 }}>
        {options.map((opt) => {
          const on = selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => toggle(opt.id)}
              aria-pressed={on}
              style={{
                ...optionRow,
                borderColor: on ? "var(--ink)" : "var(--border)",
                background: on ? "var(--bg-2)" : "var(--surface)",
              }}
            >
              <span
                aria-hidden
                style={{
                  ...marker,
                  borderRadius: multiSelect ? 5 : 999,
                  borderColor: on ? "var(--ink)" : "var(--border-2)",
                  background: on ? "var(--ink)" : "transparent",
                }}
              >
                {on && <IconCheck size={11} stroke={3} color="var(--surface)" />}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: 13.5, color: "var(--ink)", fontWeight: 500, display: "block" }}>{opt.label}</span>
                {opt.description && (
                  <span style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.45, display: "block", marginTop: 2 }}>{opt.description}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {allowOther && (
        <input
          value={otherText}
          onChange={(e) => setOtherText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder={otherPlaceholder}
          style={otherInput}
          aria-label="Type your own answer"
        />
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14 }}>
        <button
          type="button"
          className="v-btn v-btn--primary v-focus"
          onClick={submit}
          disabled={!canSubmit}
        >
          {submitLabel}
          <IconArrowRight size={14} stroke={2} style={{ flexShrink: 0 }} />
        </button>
        {onChat && (
          <button type="button" className="v-btn v-focus" onClick={onChat} style={{ gap: 7 }}>
            <IconMessage size={14} stroke={1.75} style={{ flexShrink: 0 }} />
            Just chat about it
          </button>
        )}
      </div>
    </div>
  );
}

const wrap: CSSProperties = {
  padding: 16,
  borderRadius: 14,
  border: "0.5px solid var(--border)",
  background: "var(--bg-2)",
};

const questionText: CSSProperties = {
  margin: 0,
  fontSize: 15,
  lineHeight: 1.45,
  color: "var(--ink)",
  fontWeight: 500,
};

const optionRow: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  width: "100%",
  textAlign: "left",
  padding: "10px 12px",
  borderRadius: 11,
  border: "0.5px solid var(--border)",
  background: "var(--surface)",
  cursor: "pointer",
};

const marker: CSSProperties = {
  flexShrink: 0,
  width: 17,
  height: 17,
  marginTop: 1,
  border: "1.5px solid var(--border-2)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

const otherInput: CSSProperties = {
  width: "100%",
  marginTop: 8,
  padding: "10px 12px",
  borderRadius: 11,
  border: "0.5px solid var(--border-2)",
  background: "var(--surface)",
  color: "var(--ink)",
  fontSize: 13.5,
  fontFamily: "var(--font-ui)",
  outline: "none",
};

export default VanceQuestion;
