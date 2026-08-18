/**
 * GovernorTray — right-side slide-in listing every pending approval
 * (brief Phase 4). Two real feeds render as one oldest-first list:
 * autonomy approvals (usePendingApprovals) and OpenClaw bridge holds
 * (useBridgeApprovals). `a` approves, `d` denies, j/k moves, Esc closes.
 *
 * Every decision goes to the real endpoint through the callbacks the
 * hooks expose; the card animates out only alongside that POST, and a
 * network failure puts the card back with an error toast. Feed errors
 * render as plain degraded lines — an empty list never hides an outage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { buildTrayItems, moveIndex, type TrayItem } from "./engineLogic";
import type { ApprovalItem } from "../../hooks/usePendingApprovals";
import type { BridgeApprovalItem } from "../../hooks/useBridgeApprovals";
import { agoLabel } from "../views/engineHome.helpers";
import { toast } from "../../lib/uiEvents";

interface Props {
  open: boolean;
  onClose: () => void;
  nowMs: number;
  autonomyItems: ApprovalItem[];
  autonomyError: string | null;
  onApprove: (id: string) => Promise<void>;
  onDeny: (id: string) => Promise<void>;
  bridgeItems: BridgeApprovalItem[];
  bridgeError: string | null;
  onBridgeResolve: (approvalId: string, approved: boolean) => Promise<void>;
}

function isTyping(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  if (!node) return false;
  const tag = node.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return node.isContentEditable === true;
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function GovernorTray({
  open, onClose, nowMs,
  autonomyItems, autonomyError, onApprove, onDeny,
  bridgeItems, bridgeError, onBridgeResolve,
}: Props) {
  // Cards mid-exit stay rendered (by key) until their collapse ends, so a
  // decision animates out instead of popping when the hook drops the item.
  const [leaving, setLeaving] = useState<Map<string, TrayItem>>(new Map());
  const [selKey, setSelKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const liveItems = useMemo(
    () => buildTrayItems(autonomyItems, bridgeItems, nowMs).filter((i) => !leaving.has(i.key)),
    [autonomyItems, bridgeItems, nowMs, leaving],
  );

  // Render order: live + leaving, re-sorted the same way so an exiting card
  // holds its slot while the ones below slide up into it.
  const renderItems = useMemo(() => {
    const merged = [...liveItems, ...leaving.values()];
    return merged.sort((x, y) => x.createdAt - y.createdAt);
  }, [liveItems, leaving]);

  const selIdx = selKey ? liveItems.findIndex((i) => i.key === selKey) : -1;

  const move = useCallback((delta: number) => {
    const next = moveIndex(selIdx, delta, liveItems.length);
    setSelKey(next >= 0 ? liveItems[next].key : null);
    if (next >= 0) {
      const el = listRef.current?.querySelector(`[data-traykey="${liveItems[next].key}"]`);
      el?.scrollIntoView({ block: "nearest" });
    }
  }, [selIdx, liveItems]);

  const decide = useCallback((item: TrayItem, approved: boolean) => {
    // Move the selection off the card that is leaving.
    const idx = liveItems.findIndex((i) => i.key === item.key);
    const remaining = liveItems.filter((i) => i.key !== item.key);
    setSelKey(remaining.length > 0 ? remaining[Math.min(idx, remaining.length - 1)]?.key ?? null : null);

    setLeaving((prev) => new Map(prev).set(item.key, item));
    const settle = (ok: boolean) => {
      window.setTimeout(() => {
        setLeaving((prev) => {
          const next = new Map(prev);
          next.delete(item.key);
          return next;
        });
        if (!ok) toast("Decision did not reach the backend. The hold is still pending.", { type: "error" });
      }, reducedMotion() ? 0 : 260);
    };

    const post = item.source === "autonomy"
      ? (approved ? onApprove(item.id) : onDeny(item.id))
      : onBridgeResolve(item.id, approved);
    post.then(() => settle(true)).catch(() => settle(false));
  }, [liveItems, onApprove, onDeny, onBridgeResolve]);

  // Tray-scoped keys, active only while open: j/k select, a approve,
  // d deny, Esc close. Never steals keys from a focused field.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); move(1); return; }
      if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); move(-1); return; }
      if (e.key === "a" || e.key === "d") {
        const target = selIdx >= 0 ? liveItems[selIdx] : liveItems[0];
        if (target) { e.preventDefault(); decide(target, e.key === "a"); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, move, decide, selIdx, liveItems, onClose]);

  if (!open) return null;

  return (
    <>
      <div className="eng-tray-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="eng-tray" role="dialog" aria-label="Governor holds">
        <div className="eng-tray-head">
          <span className="eng-sec-label">Governor</span>
          <span className="eng-sec-count">{liveItems.length}</span>
          <span className="eng-sec-line" />
          <button type="button" className="eng-iconbtn" aria-label="Close" onClick={onClose}>
            <IconX size={13} stroke={2} />
          </button>
        </div>

        <div ref={listRef} className="eng-tray-list">
          {autonomyError && (
            <div className="eng-tray-degraded">autonomy feed: {autonomyError}</div>
          )}
          {bridgeError && (
            <div className="eng-tray-degraded">bridge feed: {bridgeError}</div>
          )}

          {renderItems.length === 0 && !autonomyError && !bridgeError && (
            <div className="eng-tray-empty">Nothing waiting on you.</div>
          )}

          {renderItems.map((item) => {
            const isLeaving = leaving.has(item.key);
            const isSel = item.key === selKey && !isLeaving;
            return (
              <div key={item.key} className={`eng-tray-slot${isLeaving ? " is-leaving" : ""}`}>
                <div className="eng-tray-cardwrap">
                  <div
                    data-traykey={item.key}
                    className={`eng-tray-card${isSel ? " is-sel" : ""}`}
                    role="button"
                    tabIndex={-1}
                    onClick={() => setSelKey(item.key)}
                  >
                    <div className="eng-tray-cardtop">
                      <span className="eng-heldot" />
                      <span className="eng-tray-title">{item.title}</span>
                    </div>
                    <div className="eng-tray-meta">
                      {item.tag && <span>{item.tag}</span>}
                      <span>{agoLabel(nowMs, item.createdAt * 1000)} waiting</span>
                      {item.source === "bridge" && <span>bridge</span>}
                    </div>
                    <div className="eng-tray-actions">
                      <button type="button" className="eng-ghostbtn" onClick={(e) => { e.stopPropagation(); decide(item, true); }}>
                        Approve <kbd className="eng-kbd">a</kbd>
                      </button>
                      <button type="button" className="eng-ghostbtn" onClick={(e) => { e.stopPropagation(); decide(item, false); }}>
                        Deny <kbd className="eng-kbd">d</kbd>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="eng-tray-foot">a approve · d deny · esc close</div>
      </aside>
    </>
  );
}
