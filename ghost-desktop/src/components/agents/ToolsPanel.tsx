/**
 * ToolsPanel, the Tool Forge surface inside AgentsView.
 *
 * Vance can author its own tools. They are governed here before they are allowed
 * to run: a tool moves Draft -> Registered -> Disabled under explicit control.
 * Running is GATED: authored code never executes in-process. It runs only
 * through a live OpenClaw exec runtime, otherwise a run returns an honest gated
 * result (runtime_unavailable / needs a registered tool). No payment, no real
 * sends; risky actions defer to approval.
 *
 * Reads/writes via useForge against /api/v3/forge. No fabricated state.
 */

import { useState } from "react";
import { IconArrowRight, IconTrash, IconPlayerPlay, IconKey } from "@tabler/icons-react";
import { useForge, type ForgeTool, type ForgeStatus, type ForgeRunResult, type UseForgeReturn } from "../../hooks/useForge";
import { toast } from "../../lib/uiEvents";

// Navigate to Settings via the app-wide ghost:navigate signal (App.tsx listens).
// Points the user at the add-a-key step without threading a nav prop.
function goToSettings(): void {
  try {
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } }));
  } catch {
    /* no-window: no-op */
  }
}

// Inline, honest "add a model key" pointer. The registry works now; running a
// tool needs a live runtime, which needs a funded model. Never a hard gate.
function AddKeyLink({ note }: { note: string }) {
  return (
    <button
      type="button"
      onClick={goToSettings}
      className="v-focus"
      style={{
        display: "inline-flex", alignItems: "center", gap: 7,
        margin: "10px 0 0", padding: "5px 10px",
        background: "var(--bg-2)", border: "0.5px solid var(--border)",
        borderRadius: "var(--r-control)", cursor: "pointer",
        fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-2)",
        transition: "border-color var(--dur-1) var(--ease)",
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "var(--ink-4)")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "var(--border)")}
    >
      <IconKey size={13} stroke={1.6} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
      <span>{note}</span>
      <span style={{ color: "var(--ink)", fontWeight: 500 }}>Open Settings</span>
      <IconArrowRight size={13} stroke={1.6} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
    </button>
  );
}

// Tool lifecycle chip. Draft = authored, not yet allowed to run. Registered =
// governed in. Disabled = held back.
const TOOL_CHIP: Record<ForgeStatus, { word: string; fg: string; bg: string; border: string }> = {
  draft:      { word: "Draft",      fg: "var(--approval)", bg: "color-mix(in srgb, var(--approval) 12%, transparent)", border: "color-mix(in srgb, var(--approval) 40%, transparent)" },
  registered: { word: "Registered", fg: "var(--success)", bg: "var(--success-bg)", border: "color-mix(in srgb, var(--success) 40%, transparent)" },
  disabled:   { word: "Disabled",   fg: "var(--ink-3)", bg: "var(--bg-3)", border: "var(--border)" },
};

function ToolChip({ status }: { status: ForgeStatus }) {
  const c = TOOL_CHIP[status] ?? TOOL_CHIP.draft;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      fontSize: 10.5, letterSpacing: "0.04em",
      padding: "2px 8px", borderRadius: 999,
      color: c.fg, background: c.bg, border: `0.5px solid ${c.border}`,
      whiteSpace: "nowrap", flexShrink: 0,
    }}>
      {c.word}
    </span>
  );
}

// Plain-language reading of a gated run result. Never claims success unless the
// runtime actually ran the tool.
function runMessage(r: ForgeRunResult): { text: string; tone: "ok" | "gated" | "error" } {
  if (r.ran) return { text: "Ran through the live runtime.", tone: "ok" };
  switch (r.reason) {
    case "runtime_unavailable":
      return { text: "Needs a live runtime. Authored code is never run in-process, so this is held until an OpenClaw exec runtime is available.", tone: "gated" };
    case "not_registered":
      return { text: `Register this tool before it can run (currently ${r.status ?? "draft"}).`, tone: "gated" };
    case "not_found":
      return { text: "That tool no longer exists.", tone: "error" };
    case "runtime_error":
      return { text: "The runtime hit a snag on that one. Give it a moment and try again.", tone: "error" };
    default:
      return { text: "This run is held for now. Nothing executed.", tone: "gated" };
  }
}

export function ToolsPanel() {
  const forge = useForge();
  const notConfigured = forge.status?.available === false;

  return (
    <div>
      {/* Governance note, Vance authors tools, you govern them here. */}
      <div className="v-card" style={{ padding: 18, marginBottom: 18 }}>
        <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 20, color: "var(--ink)", margin: 0 }}>
          The Forge.
        </h3>
        <p style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.55, margin: "8px 0 0", maxWidth: "64ch" }}>
          Vance can author new tools for itself. They are governed here before
          they are allowed to run: a tool starts as a Draft, becomes Registered
          when you allow it, and can be Disabled at any time. Running is gated:
          authored code never runs in-process, only through a live runtime, and
          risky actions still defer to approval.
        </p>
        <p style={{ fontSize: 11, color: "var(--ink-3)", margin: "12px 0 0", lineHeight: 1.5 }}>
          {notConfigured
            ? "The tool forge isn't connected yet. It'll light up in a later release."
            : forge.status?.runtime_available
              ? "A runtime is live: registered tools can run. Risky actions still defer to approval."
              : "No live runtime yet, so Run will return a held result rather than executing. Authoring and registering tools works now. No payment, no real sends."}
        </p>
        {/* Coherent next step: the registry works now, running needs a model key. */}
        {!notConfigured && !forge.status?.runtime_available && (
          <AddKeyLink note="To run a registered tool, add a model key." />
        )}
      </div>

      {notConfigured ? (
        <EmptyCard
          title="Not connected yet"
          body="The tool forge will light up in a later release. When it does, tools Vance authors will appear here for you to govern."
        />
      ) : forge.loading && forge.tools.length === 0 ? (
        <EmptyCard title="Loading tools" body="Reading the tool registry." />
      ) : forge.tools.length === 0 ? (
        <EmptyCard
          title="No tools yet"
          body="When Vance authors a tool, it lands here as a Draft for you to review and register before it can ever run."
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {forge.tools.map((t) => (
            <ToolCard key={t.id} tool={t} forge={forge} />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolCard({ tool, forge }: { tool: ForgeTool; forge: UseForgeReturn }) {
  const [lastRun, setLastRun] = useState<ForgeRunResult | null>(null);
  const [busy, setBusy] = useState(false);

  const handleRegister = async () => {
    await forge.register(tool.id);
    toast(`${tool.name} registered`, { type: "success" });
  };

  const handleRemove = async () => {
    await forge.remove(tool.id);
    toast(`${tool.name} removed`);
  };

  const handleRun = async () => {
    if (busy) return;
    setBusy(true);
    const res = await forge.run(tool.id);
    setBusy(false);
    setLastRun(res);
    if (!res) { toast("Vance can't reach its local engine. It may still be starting, give it a few seconds and retry.", { type: "error" }); return; }
    const m = runMessage(res);
    toast(m.text, { type: m.tone === "ok" ? "success" : m.tone === "error" ? "error" : "default" });
  };

  return (
    <div className="v-card" style={{ padding: 16, opacity: tool.status === "disabled" ? 0.7 : 1 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 14, color: "var(--ink)", fontWeight: 500 }}>{tool.name}</span>
            <ToolChip status={tool.status} />
            <span className="v-pill" style={{ padding: "2px 8px", fontSize: 10.5, color: "var(--ink-3)" }}>{tool.language}</span>
          </div>
          {tool.description && (
            <p style={{ fontSize: 12, color: "var(--ink-2)", lineHeight: 1.5, margin: "6px 0 0", maxWidth: "62ch" }}>
              {tool.description}
            </p>
          )}
        </div>
        <button
          onClick={() => void handleRemove()}
          className="v-focus v-tip"
          data-tip="Remove this tool"
          aria-label="Remove this tool"
          style={{
            background: "transparent", border: "0.5px solid var(--border)",
            borderRadius: 6, padding: 4, cursor: "pointer",
            color: "var(--ink-3)", display: "inline-flex", flexShrink: 0,
          }}
        >
          <IconTrash size={14} stroke={1.5} />
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        {tool.status === "draft" && (
          <button onClick={() => void handleRegister()} className="v-btn v-btn--ghost v-btn--sm v-focus">
            Register
            <span className="v-btn-icon"><IconArrowRight size={13} stroke={1.6} /></span>
          </button>
        )}
        <button
          onClick={() => void handleRun()}
          disabled={busy}
          className="v-btn v-btn--primary v-btn--sm v-focus"
        >
          <IconPlayerPlay size={13} stroke={1.6} style={{ flexShrink: 0 }} />
          {busy ? "Running" : "Run"}
        </button>
      </div>

      {/* Honest gated result, shown plainly, never fabricated. */}
      {lastRun && (
        <RunResultLine result={lastRun} />
      )}
    </div>
  );
}

function RunResultLine({ result }: { result: ForgeRunResult }) {
  const m = runMessage(result);
  const color = m.tone === "ok" ? "var(--success)" : m.tone === "error" ? "var(--error)" : "var(--ink-3)";
  return (
    <p style={{ fontSize: 11, color, lineHeight: 1.5, margin: "10px 0 0", borderTop: "0.5px solid var(--border)", paddingTop: 10 }}>
      {m.text}
    </p>
  );
}

function EmptyCard({ title, body }: { title: string; body: string }) {
  return (
    <div style={{
      padding: "48px 40px", textAlign: "center",
      border: "0.5px dashed var(--border)", borderRadius: 14, background: "var(--surface)",
    }}>
      <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0 }}>
        {title}
      </h3>
      <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "8px auto 0", maxWidth: 420, lineHeight: 1.55 }}>
        {body}
      </p>
    </div>
  );
}
