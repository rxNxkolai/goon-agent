/**
 * AppRail — the five-tab YC navigation (engine primitive, replaces Sidebar
 * on the shell). Home, Agents, Tasks, Automations, Settings + Sessions.
 * Hidden views stay routable through the command palette. Carries the
 * approval chime (this rail is always mounted, same as the old Sidebar).
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  IconBolt, IconChecklist, IconHome, IconPlus, IconSettings, IconUsers,
} from "@tabler/icons-react";
import { emitApprovalRequested, toast } from "../../lib/uiEvents";
import { useChatHistory } from "../../hooks/useChatHistory";
import { useAgents } from "../../hooks/useAgents";
import { useAutonomy } from "../../hooks/useAutonomy";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useBridgeApprovals } from "../../hooks/useBridgeApprovals";
import { RAIL_ITEMS } from "./engineLogic";
import { agoLabel } from "../views/engineHome.helpers";
import { VMark } from "../ui/VMark";
import type { View } from "../../App";

const RAIL_ICONS: Record<string, typeof IconHome> = {
  home: IconHome,
  agents: IconUsers,
  tasks: IconChecklist,
  automations: IconBolt,
  settings: IconSettings,
};

interface Props {
  active: View;
  onNavigate: (view: View) => void;
  isOnline: boolean;
}

/** Deterministic star positions for the egg overlay (no randomness). */
const STARS = Array.from({ length: 36 }, (_, i) => ({
  left: (i * 37) % 100,
  top: (i * 53) % 100,
  d: (i * 97) % 1400,
}));

function Starfield(): ReactElement {
  return (
    <div className="eng-starfield" aria-hidden="true">
      {STARS.map((s, i) => (
        <span key={i} style={{ left: `${s.left}%`, top: `${s.top}%`, animationDelay: `${s.d}ms` }} />
      ))}
    </div>
  );
}

export function AppRail({ active, onNavigate, isOnline }: Props): ReactElement {
  const { chats, activeChatId, selectChat, startNewChat } = useChatHistory();
  const { agents } = useAgents();

  // Approval chime: the rail is always mounted, so it stays the single
  // global source for the "approval requested" sound (moved from Sidebar).
  const pending = usePendingApprovals();
  const bridge = useBridgeApprovals();
  const pendingCount = (pending.approvals?.length ?? 0) + (bridge.approvals?.length ?? 0);
  const prevPendingCount = useRef(pendingCount);
  useEffect(() => {
    if (pendingCount > prevPendingCount.current) emitApprovalRequested();
    prevPendingCount.current = pendingCount;
  }, [pendingCount]);

  // Easter eggs (brief Phase 6): five quick logo clicks bring a starfield
  // and a flat "no."; "vance, dance" in the composer spins the mark once.
  // Reduced motion keeps the jokes but drops the visuals.
  const [stars, setStars] = useState(false);
  const [dancing, setDancing] = useState(false);
  const clicksRef = useRef<number[]>([]);
  const reduced = () => {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
  };
  const onLogoClick = () => {
    const now = Date.now();
    clicksRef.current = [...clicksRef.current.filter((t) => now - t < 2_000), now];
    if (clicksRef.current.length >= 5) {
      clicksRef.current = [];
      toast("no.");
      if (!reduced()) {
        setStars(true);
        window.setTimeout(() => setStars(false), 3_000);
      }
    }
  };
  useEffect(() => {
    const onDance = () => {
      toast("no comment.");
      if (!reduced()) {
        setDancing(true);
        window.setTimeout(() => setDancing(false), 950);
      }
    };
    window.addEventListener("vance:egg-dance", onDance);
    return () => window.removeEventListener("vance:egg-dance", onDance);
  }, []);

  // Kill switch from anywhere: the palette dispatches vance:pause-all /
  // vance:resume-all, and this rail (always mounted) owns the real calls.
  // Toasts reflect only the state the backend read back; a miss is an error.
  const { pauseAll, resumeAll } = useAutonomy();
  useEffect(() => {
    const onPause = () => {
      void pauseAll("command palette").then((ks) => {
        if (ks?.paused) toast("Paused. Nothing runs unattended until you resume.");
        else toast("Pause did not land. Is the backend reachable?", { type: "error" });
      });
    };
    const onResume = () => {
      void resumeAll().then((ks) => {
        if (ks && !ks.paused) toast("Resumed. Scoped automations can fire again.");
        else toast("Resume did not land. Is the backend reachable?", { type: "error" });
      });
    };
    window.addEventListener("vance:pause-all", onPause);
    window.addEventListener("vance:resume-all", onResume);
    return () => {
      window.removeEventListener("vance:pause-all", onPause);
      window.removeEventListener("vance:resume-all", onResume);
    };
  }, [pauseAll, resumeAll]);

  const recentChats = useMemo(() => chats.slice(0, 6), [chats]);
  const counts: Partial<Record<string, number>> = { agents: agents.length };

  return (
    <nav
      aria-label="Primary"
      style={{
        width: 208, flex: "0 0 208px",
        borderRight: "1px solid var(--border)", background: "var(--bg-2)",
        display: "flex", flexDirection: "column",
        padding: "10px 8px", gap: 1, zIndex: 3,
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px 12px", fontWeight: 600, fontSize: "var(--t-row)", letterSpacing: "-0.01em", color: "var(--ink)", cursor: "default", userSelect: "none" }}
        onClick={onLogoClick}
      >
        <span className={dancing ? "eng-dance" : undefined} style={{ display: "inline-flex" }}>
          <VMark size={20} />
        </span>
        Vance
      </div>
      {stars && <Starfield />}

      {RAIL_ITEMS.map((item) => {
        const Icon = RAIL_ICONS[item.key] ?? IconHome;
        const isActive = active === item.view;
        const count = counts[item.key];
        const holdBadge = item.key === "home" && pendingCount > 0 ? pendingCount : null;
        return (
          <button
            key={item.key}
            type="button"
            className={isActive ? "eng-rail-item is-active" : "eng-rail-item"}
            aria-current={isActive ? "page" : undefined}
            onClick={() => onNavigate(item.view)}
          >
            <span style={{ width: 15, display: "inline-flex", justifyContent: "center", color: isActive ? "var(--ink)" : "var(--ink-3)" }}>
              <Icon size={15} stroke={1.6} />
            </span>
            {item.label}
            {holdBadge !== null && (
              <span
                title={`${holdBadge} waiting on you`}
                style={{
                  marginLeft: "auto", minWidth: 16, height: 16, padding: "0 4px",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  borderRadius: 8, background: "var(--approval-bg)", border: "1px solid var(--approval-border)",
                  fontFamily: "var(--font-mono)", fontSize: 9.5, color: "var(--approval-ink-2)",
                }}
              >
                {holdBadge}
              </span>
            )}
            {holdBadge === null && typeof count === "number" && count > 0 && (
              <span style={{ marginLeft: "auto", fontFamily: "var(--font-mono)", fontSize: "var(--t-micro)", color: "var(--ink-4)" }}>
                {count}
              </span>
            )}
          </button>
        );
      })}

      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "14px 8px 4px" }}>
        <span style={{ fontSize: "var(--t-micro)", fontWeight: 500, color: "var(--ink-3)" }}>Sessions</span>
        <button
          type="button"
          className="eng-iconbtn"
          style={{ marginLeft: "auto", width: 18, height: 18 }}
          title="New session"
          aria-label="New session"
          onClick={() => {
            startNewChat();
            window.dispatchEvent(new CustomEvent("ghost:new-chat"));
            window.dispatchEvent(new CustomEvent("vance:new-session"));
            onNavigate("home");
          }}
        >
          <IconPlus size={11} stroke={2} />
        </button>
      </div>
      <div style={{ overflowY: "auto", minHeight: 0 }}>
        {recentChats.map((chat) => (
          <button
            key={chat.id}
            type="button"
            className={chat.id === activeChatId ? "eng-rail-chat is-active" : "eng-rail-chat"}
            title={chat.title}
            onClick={() => {
              selectChat(chat.id);
              window.dispatchEvent(new CustomEvent("vance:open-chat"));
              onNavigate("home");
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: "50%", flex: "none", background: chat.id === activeChatId ? "var(--accent)" : "var(--ink-4)" }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)", fontSize: 11 }}>{chat.title}</span>
            <span style={{ marginLeft: "auto", flex: "none", fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-3)" }}>{agoLabel(Date.now(), chat.updatedAt)}</span>
          </button>
        ))}
      </div>

      <div style={{ flex: 1 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8, borderTop: "1px solid var(--border)", marginTop: 6, fontSize: "var(--t-meta)", color: "var(--ink-3)" }}>
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: isOnline ? "var(--success)" : "var(--ink-4)", flex: "none" }} />
        {isOnline ? "Connected · local" : "Reconnecting"}
      </div>
    </nav>
  );
}
