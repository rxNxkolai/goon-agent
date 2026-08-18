/**
 * ReceiptPanel — the printed receipt, Home's quick proof surface
 * (brief Phase 5). A 360px right slide holding a paper card: the real
 * receipt printed line by line in mono, a torn bottom edge, the task id
 * as the receipt number, and a barcode drawn deterministically from that
 * id. Data is useTaskReceipt only — absent fields print nothing, a
 * missing receipt says "no receipt yet", and the round-number stamp
 * fires purely on the real figures (Phase 6 egg, built with the paper).
 * The full document drawer stays one click away in Tasks.
 */
import { useEffect, useMemo } from "react";
import { IconX } from "@tabler/icons-react";
import { useTaskReceipt } from "../../hooks/useTaskReceipt";
import {
  barcodePattern, isSuspiciouslyRound, receiptPrintLines,
} from "./engineLogic";

interface Props {
  taskId: string;
  title: string;
  onClose: () => void;
  onOpenFull: () => void;
}

export function ReceiptPanel({ taskId, title, onClose, onOpenFull }: Props) {
  const { receipt, loading, error } = useTaskReceipt(taskId, true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const lines = useMemo(() => receiptPrintLines(receipt), [receipt]);
  const bars = useMemo(() => barcodePattern(taskId), [taskId]);
  const stamped = useMemo(() => {
    const real = receipt?.usage_real;
    const cost = real?.present ? real.cost_usd : receipt?.tokens_and_cost?.estimated_cost_usd;
    const tokens = real?.present
      ? (real.tokens_in ?? 0) + (real.tokens_out ?? 0)
      : receipt?.tokens_and_cost?.total_tokens_estimated;
    return isSuspiciouslyRound(cost ?? null, tokens ?? null);
  }, [receipt]);

  return (
    <>
      <div className="eng-tray-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="eng-receiptpanel" role="dialog" aria-label={`Receipt ${taskId}`}>
        <div className="eng-tray-head">
          <span className="eng-sec-label">Receipt</span>
          <span className="eng-sec-line" />
          <button type="button" className="eng-iconbtn" aria-label="Close" onClick={onClose}>
            <IconX size={13} stroke={2} />
          </button>
        </div>

        <div className="eng-receipt-scroll">
          <div className="eng-paper">
            <div className="eng-paper-no">nº {taskId}</div>
            <div className="eng-paper-title">{title}</div>
            <div className="eng-paper-rule" />

            {loading && lines.length === 0 && (
              <div className="eng-paper-line" style={{ color: "var(--ink-4)" }}>printing…</div>
            )}
            {!loading && error && lines.length === 0 && (
              <div className="eng-paper-line" style={{ color: "var(--ink-4)" }}>{error}</div>
            )}

            {lines.map((l, i) => (
              <div
                key={l.key}
                className="eng-paper-line"
                style={{ "--d": `${i * 70}ms` } as React.CSSProperties}
              >
                <span className="eng-paper-label">{l.label}</span>
                <span className={l.mono ? "eng-paper-val is-mono" : "eng-paper-val"}>{l.value}</span>
              </div>
            ))}

            {stamped && <div className="eng-paper-stamp">suspiciously round</div>}

            <div className="eng-paper-rule" style={{ marginTop: 12 }} />
            <div className="eng-barcode" aria-hidden="true">
              {bars.map((w, i) => (
                <span key={i} style={{ width: w }} />
              ))}
            </div>
            <div className="eng-paper-no" style={{ textAlign: "center" }}>{taskId}</div>
          </div>
        </div>

        <div className="eng-tray-foot">
          <button type="button" className="eng-ghostbtn" onClick={onOpenFull}>
            Full receipt in Tasks →
          </button>
        </div>
      </aside>
    </>
  );
}
