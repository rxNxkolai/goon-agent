/**
 * Vance v3 — Settings. 280px left sub-nav + full-width content. No right rail.
 */
import { useState, useEffect } from "react";
import { ScrollArea } from "../ui/ScrollArea";
import {
  IconMail, IconCalendar, IconWorld, IconBrandNotion, IconBrandSlack, IconBrandGithub,
  IconX, IconSearch, IconArrowRight, IconKey, IconCheck, IconAlertTriangle,
} from "@tabler/icons-react";
import { toast } from "../../lib/uiEvents";
import { useSettings, PROVIDERS, MODELS } from "../../hooks/useSettings";
import { useModelKey, type KeyProvider } from "../../hooks/useModelKey";
import { useDiagnostics } from "../../hooks/useDiagnostics";
import { useVoiceStatus } from "../../hooks/useVoiceStatus";
import { useVanceMode } from "../../hooks/useVanceMode";
import { useGoogle } from "../../hooks/useGoogle";
import { useDesktopOperator } from "../../hooks/useDesktopOperator";
import { OperatorApprovalCard } from "../desktop/OperatorApprovalCard";
import { AUTONOMY_CHANGED_EVENT, readAutonomyMode } from "../../lib/autonomy";
import { LimitHint } from "../ui/LimitHint";
import { Dropdown } from "../ui/Dropdown";
import type { Session } from "@supabase/supabase-js";

type Tab =
  | "models"
  | "behavior"
  | "privacy"
  | "privacyRouting"
  | "voiceGateway"
  | "computerUse"
  | "connections"
  | "permissions"
  | "accessibility"
  | "account"
  | "about";

const TABS: { id: Tab; label: string; section?: string }[] = [
  { id: "models",          label: "Models" },
  { id: "behavior",        label: "Behavior" },
  { id: "privacy",         label: "Privacy & data" },
  { id: "privacyRouting",  label: "Privacy & local models" },
  { id: "voiceGateway",    label: "Voice gateway" },
  { id: "computerUse",     label: "Computer use" },
  { id: "connections",     label: "Connections", section: "Services" },
  { id: "permissions",     label: "Permissions" },
  { id: "accessibility",   label: "Accessibility" },
  { id: "account",         label: "Account",     section: "Support" },
  { id: "about",           label: "About" },
];

interface Props {
  session: Session | null;
  getAuthHeaders: () => Record<string, string>;
}

export function SettingsView({ session, getAuthHeaders }: Props) {
  const [tab, setTab] = useState<Tab>("models");
  const settingsHook = useSettings();
  const google = useGoogle(session, getAuthHeaders);

  return (
    <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
      {/* Left sub-nav — editorial section grouping, themed active state, tactile rows. */}
      <nav style={{ width: 236, minWidth: 236, padding: "32px 16px 24px", borderRight: "0.5px solid var(--border)", overflowY: "auto", flexShrink: 0 }}>
        <div style={{ padding: "0 10px 16px", fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 26, letterSpacing: "-0.01em", color: "var(--ink)" }}>Settings</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {TABS.map((t, i) => (
            <div key={t.id}>
              {t.section && i > 0 && (
                <div className="v-eyebrow" style={{ padding: "16px 10px 8px", fontSize: 9.5, color: "var(--ink-4)" }}>{t.section}</div>
              )}
              <NavRow label={t.label} active={tab === t.id} onClick={() => setTab(t.id)} />
            </div>
          ))}
        </div>
      </nav>

      {/* Main content. Centered, responsive column so the page fills a maximized
          window instead of cramming to the left. */}
      <ScrollArea contentStyle={{ padding: "32px 40px" }}>
        <div style={{ width: "100%", maxWidth: "var(--content-narrow)", margin: "0 auto" }}>
          {tab === "models" && <ModelsTab settingsHook={settingsHook} />}
          {tab === "behavior" && <BehaviorTab settingsHook={settingsHook} />}
          {tab === "privacy" && <PrivacyTab />}
          {tab === "privacyRouting" && <PrivacyRoutingTab />}
          {tab === "voiceGateway" && <VoiceGatewayTab />}
          {tab === "computerUse" && <ComputerUseTab />}
          {tab === "connections" && <ConnectionsTab google={google} />}
          {tab === "permissions" && <PermissionsTab settingsHook={settingsHook} />}
          {tab === "accessibility" && <AccessibilityTab settingsHook={settingsHook} />}
          {tab === "account" && <AccountTab />}
          {tab === "about" && <AboutTab />}
        </div>
      </ScrollArea>
    </div>
  );
}

// Left-rail row. Active reads as an ink marker + themed surface; idle rows lift
// quietly on hover. No hardcoded color — pulls from the token system so it holds
// across all ten themes.
function NavRow({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="v-focus"
      aria-current={active ? "page" : undefined}
      style={{
        position: "relative",
        width: "100%",
        textAlign: "left",
        padding: "8px 12px",
        background: active ? "var(--bg-3)" : hover ? "var(--bg-2)" : "transparent",
        border: "none",
        borderRadius: 8,
        color: active ? "var(--ink)" : "var(--ink-2)",
        fontFamily: "var(--font-ui)",
        fontSize: 13,
        fontWeight: active ? 500 : 400,
        cursor: "pointer",
        transition: "background var(--dur-1) var(--ease), color var(--dur-1) var(--ease)",
      }}
    >
      {/* Active marker — a short ink bar, the one persistent anchor in the rail. */}
      <span
        aria-hidden
        style={{
          position: "absolute",
          left: 3,
          top: "50%",
          // Fixed height + GPU-friendly scaleY animation (no layout thrash).
          height: 15,
          transform: active ? "translateY(-50%) scaleY(1)" : "translateY(-50%) scaleY(0)",
          transformOrigin: "center",
          width: 2.5,
          borderRadius: 999,
          background: "var(--ink)",
          opacity: active ? 1 : 0,
          transition: "transform var(--dur-2) var(--ease), opacity var(--dur-2) var(--ease)",
        }}
      />
      {label}
    </button>
  );
}

function H1({ children }: { children: React.ReactNode }) {
  return <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 28, letterSpacing: "-0.01em", color: "var(--ink)", margin: 0, marginBottom: 16 }}>{children}</h2>;
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="v-card" style={{ padding: "16px 20px", marginBottom: 16 }}>{children}</div>;
}

function Row({ label, hint, control }: { label: string; hint?: string; control: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderBottom: "0.5px solid var(--border)", gap: 16 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, color: "var(--ink)" }}>{label}</div>
        {hint && <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>{hint}</div>}
      </div>
      {control}
    </div>
  );
}

// Mono key/value line for Dev/Your-Own detail blocks.
function Line({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", gap: 8, padding: "2px 0" }}>
      <span style={{ color: "var(--ink-4)", minWidth: 180 }}>{k}</span>
      <span style={{ color: "var(--ink-2)", wordBreak: "break-word" }}>{v}</span>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      style={{
        width: 34,
        height: 20,
        borderRadius: 999,
        background: on ? "var(--ink)" : "var(--border-2)",
        border: "none",
        position: "relative",
        cursor: "pointer",
        transition: "background 150ms ease",
        flexShrink: 0,
      }}
    >
      <span style={{
        position: "absolute",
        left: on ? 16 : 2,
        top: 2,
        width: 16,
        height: 16,
        borderRadius: "50%",
        background: on ? "var(--bg)" : "var(--surface)",
        transition: "left 150ms ease",
      }} />
    </button>
  );
}

/* ── Models ──────────────────────────────────────────────────────────────── */
function ModelsTab({ settingsHook }: { settingsHook: ReturnType<typeof useSettings> }) {
  const { settings, selectProvider, selectModel } = settingsHook;
  const providerModels = MODELS.filter((m) => m.provider === settings.provider);
  const active = MODELS.find((m) => m.id === settings.model);
  return (
    <>
      <H1>Models</H1>
      <Card>
        <div style={{ fontSize: 13, color: "var(--ink-2)", marginBottom: 4 }}>Provider</div>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 12, lineHeight: 1.5 }}>
          Your selection is what Vance uses for new chats.{active ? ` Currently ${active.name}.` : ""}
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              onClick={() => selectProvider(p.id)}
              style={{
                flex: 1,
                padding: "10px 14px",
                background: settings.provider === p.id ? "var(--bg-3)" : "transparent",
                border: "0.5px solid var(--border)",
                borderRadius: 8,
                cursor: "pointer",
                textAlign: "left",
                boxShadow: settings.provider === p.id ? "inset 0 0 0 0.5px var(--ink)" : "none",
              }}
            >
              <div style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{p.name}</div>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{p.description}</div>
            </button>
          ))}
        </div>
        <div style={{ fontSize: 13, color: "var(--ink-2)", marginBottom: 10 }}>Model</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {providerModels.map((m) => (
            <button
              key={m.id}
              onClick={() => selectModel(m.id)}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "10px 12px",
                background: settings.model === m.id ? "var(--bg-3)" : "transparent",
                border: "0.5px solid var(--border)",
                borderRadius: 8,
                cursor: "pointer",
                boxShadow: settings.model === m.id ? "inset 0 0 0 0.5px var(--ink)" : "none",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 13, color: "var(--ink)" }}>{m.name}</div>
                <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{m.description}</div>
              </div>
              <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 999, background: "var(--bg-3)", color: "var(--ink-2)" }}>{m.tier}</span>
            </button>
          ))}
        </div>
      </Card>
      <ModelKeySection />
    </>
  );
}

/* ── Bring your own model key (BYOK) ─────────────────────────────────────────
 * This is what unlocks real, non-local tasks. The key is sent straight to the
 * backend, persisted to this machine, and applied to the OpenClaw gateway. It
 * is never stored in localStorage, never echoed back, and the input is cleared
 * the moment a save lands. Status here is masked: provider + last 4 only.
 */
const KEY_PROVIDERS: { id: KeyProvider; name: string; hint: string }[] = [
  { id: "openai",     name: "OpenAI",     hint: "GPT-4o and o-series" },
  { id: "anthropic",  name: "Anthropic",  hint: "Claude models" },
  { id: "openrouter", name: "OpenRouter", hint: "OpenAI-compatible, many models" },
];

const DEFAULT_OPENROUTER_BASE = "https://openrouter.ai/api/v1";

function ProviderLabel(p: KeyProvider | null | undefined): string {
  const found = KEY_PROVIDERS.find((x) => x.id === p);
  return found ? found.name : "—";
}

function ModelKeySection() {
  const mk = useModelKey();
  const [provider, setProvider] = useState<KeyProvider>("openrouter");
  // The raw key lives in local component state ONLY for the duration of typing,
  // and is cleared on save / unmount. It is never persisted to localStorage.
  const [keyInput, setKeyInput] = useState("");
  const [baseUrl, setBaseUrl] = useState(DEFAULT_OPENROUTER_BASE);
  const [model, setModel] = useState("");
  const [feedback, setFeedback] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; reason: string } | null>(null);

  // Clear any lingering key from memory when this section unmounts.
  useEffect(() => () => setKeyInput(""), []);

  const showBaseUrl = provider === "openrouter";
  const status = mk.status;

  async function onSave() {
    if (!keyInput.trim()) {
      setFeedback({ tone: "warn", text: "Paste a key first." });
      return;
    }
    setTestResult(null);
    const res = await mk.setKey({
      provider,
      api_key: keyInput,
      base_url: showBaseUrl ? baseUrl : undefined,
      model: model || undefined,
    });
    // Clear the secret from memory immediately, success or fail.
    setKeyInput("");
    if (!res.ok) {
      setFeedback({ tone: "err", text: res.detail || "Could not save the key." });
      return;
    }
    setFeedback({
      tone: res.restart_needed ? "warn" : "ok",
      text: res.restart_needed
        ? "Saved. The gateway needs a restart to start using this key. Restart Vance, or it applies on the next run."
        : "Saved and applied. Your key is live for new tasks.",
    });
  }

  async function onTest() {
    setFeedback(null);
    const r = await mk.testKey();
    setTestResult({ ok: r.ok, reason: r.reason });
  }

  async function onDelete() {
    setTestResult(null);
    const ok = await mk.deleteKey();
    setFeedback(ok
      ? { tone: "ok", text: "Key removed from this machine." }
      : { tone: "err", text: "Could not remove the key." });
  }

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <IconKey size={16} stroke={1.6} style={{ color: "var(--ink-2)" }} />
        <div style={{ fontSize: 13, color: "var(--ink-2)" }}>Bring your own model key</div>
      </div>
      <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6, margin: "0 0 16px" }}>
        This is what unlocks real, non-local tasks. Your key is stored on this machine and used to run
        your tasks. It never leaves your device except to call your chosen provider.
      </p>

      {/* Current persisted state — masked, provider + last 4 only. Never the key. */}
      {!mk.loading && status?.configured ? (
        <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "10px 12px", marginBottom: 16, borderRadius: 8, border: "0.5px solid var(--border)", background: "var(--bg-2)" }}>
          <StatusDot tone={status.restart_needed ? "warn" : "on"} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 13, color: "var(--ink)" }}>
              {ProviderLabel(status.provider)} key saved
              {status.last4 ? (
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>{` ····${status.last4}`}</span>
              ) : null}
            </div>
            <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
              {status.model ? `Model ${status.model}. ` : ""}
              {status.base_url ? `Endpoint ${status.base_url}. ` : ""}
              {status.restart_needed ? "Restart pending to apply." : "Active."}
            </div>
          </div>
          <button onClick={() => void onDelete()} disabled={mk.saving} className="v-btn v-btn--ghost v-btn--sm v-focus">Remove</button>
        </div>
      ) : !mk.loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", marginBottom: 16, borderRadius: 8, border: "0.5px solid var(--border)", background: "var(--bg-2)" }}>
          <StatusDot tone="off" />
          <div style={{ fontSize: 13, color: "var(--ink-2)" }}>No model key set. Add one below to run real tasks.</div>
        </div>
      ) : null}

      {/* Provider radio */}
      <div style={{ fontSize: 12, color: "var(--ink-2)", marginBottom: 8 }}>Provider</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {KEY_PROVIDERS.map((p) => {
          const selected = provider === p.id;
          return (
            <button
              key={p.id}
              onClick={() => {
                setProvider(p.id);
                if (p.id === "openrouter" && !baseUrl.trim()) setBaseUrl(DEFAULT_OPENROUTER_BASE);
              }}
              className="v-focus"
              style={{
                flex: 1,
                padding: "9px 12px",
                background: selected ? "var(--bg-3)" : "transparent",
                border: "0.5px solid var(--border)",
                borderRadius: 8,
                cursor: "pointer",
                textAlign: "left",
                boxShadow: selected ? "inset 0 0 0 0.5px var(--ink)" : "none",
              }}
            >
              <div style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{p.name}</div>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{p.hint}</div>
            </button>
          );
        })}
      </div>

      {/* Masked key input */}
      <div style={{ fontSize: 12, color: "var(--ink-2)", marginBottom: 6 }}>API key</div>
      <input
        type="password"
        value={keyInput}
        onChange={(e) => setKeyInput(e.target.value)}
        placeholder={provider === "anthropic" ? "sk-ant-..." : provider === "openrouter" ? "sk-or-..." : "sk-..."}
        autoComplete="off"
        spellCheck={false}
        className="v-input v-focus"
        style={{ marginBottom: 12, fontFamily: "var(--font-mono)" }}
      />

      {/* Base URL — OpenRouter / OpenAI-compatible only */}
      {showBaseUrl && (
        <>
          <div style={{ fontSize: 12, color: "var(--ink-2)", marginBottom: 6 }}>Base URL</div>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={DEFAULT_OPENROUTER_BASE}
            autoComplete="off"
            spellCheck={false}
            className="v-input v-focus"
            style={{ marginBottom: 12, fontFamily: "var(--font-mono)" }}
          />
        </>
      )}

      {/* Optional model id */}
      <div style={{ fontSize: 12, color: "var(--ink-2)", marginBottom: 6 }}>Model id <span style={{ color: "var(--ink-4)" }}>(optional)</span></div>
      <input
        type="text"
        value={model}
        onChange={(e) => setModel(e.target.value)}
        placeholder={provider === "openrouter" ? "e.g. openai/gpt-4o-mini" : provider === "anthropic" ? "e.g. claude-sonnet-4-6" : "e.g. gpt-4o-mini"}
        autoComplete="off"
        spellCheck={false}
        className="v-input v-focus"
        style={{ marginBottom: 16, fontFamily: "var(--font-mono)" }}
      />

      {/* Actions */}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button onClick={() => void onSave()} disabled={mk.saving} className="v-btn v-btn--primary v-focus">
          {mk.saving ? "Saving…" : "Save key"}
        </button>
        <button
          onClick={() => void onTest()}
          disabled={mk.testing || !status?.configured}
          className="v-btn v-btn--ghost v-focus"
          data-tip={!status?.configured ? "Save a key first" : undefined}
        >
          {mk.testing ? "Testing…" : "Test connection"}
        </button>
      </div>

      {/* Honest feedback — save / restart-needed / error. */}
      {feedback && (
        <div style={{ display: "flex", alignItems: "flex-start", gap: 7, marginTop: 12, fontSize: 12, lineHeight: 1.5, color: feedback.tone === "err" ? "var(--error)" : feedback.tone === "warn" ? "var(--ink-2)" : "var(--success)" }}>
          {feedback.tone === "ok" ? <IconCheck size={14} stroke={2} style={{ flexShrink: 0, marginTop: 1 }} /> : <IconAlertTriangle size={14} stroke={1.75} style={{ flexShrink: 0, marginTop: 1 }} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Real probe result — true ok/fail + reason, never fabricated. */}
      {testResult && (
        <div style={{ display: "flex", alignItems: "flex-start", gap: 7, marginTop: 10, fontSize: 12, lineHeight: 1.5, color: testResult.ok ? "var(--success)" : "var(--error)" }}>
          {testResult.ok ? <IconCheck size={14} stroke={2} style={{ flexShrink: 0, marginTop: 1 }} /> : <IconAlertTriangle size={14} stroke={1.75} style={{ flexShrink: 0, marginTop: 1 }} />}
          <span>{testResult.ok ? "Connected. " : "Couldn't connect. "}{testResult.reason}</span>
        </div>
      )}

      {mk.error && !feedback && !testResult && (
        <div style={{ marginTop: 10, fontSize: 12, color: "var(--error)" }}>{mk.error}</div>
      )}
    </Card>
  );
}

/* ── Behavior ────────────────────────────────────────────────────────────── */
function BehaviorTab({ settingsHook }: { settingsHook: ReturnType<typeof useSettings> }) {
  const modes: { id: "ASK_ALWAYS" | "AUTO_SAFE" | "AUTO_MEDIUM" | "POWER"; label: string; hint: string }[] = [
    { id: "ASK_ALWAYS", label: "Manual", hint: "Pause before every action." },
    { id: "AUTO_SAFE",  label: "Safe",   hint: "Runs safe steps; asks before anything risky." },
    { id: "AUTO_MEDIUM",label: "Auto",   hint: "Runs most work on its own; pauses for high-risk steps." },
    { id: "POWER",      label: "Power",  hint: "Most autonomous. High-risk steps still ask first." },
  ];

  // The Simple / Dev / Your-Own toggle also writes autonomy_mode. When it does,
  // re-hydrate so this fine-grained control reflects the same source of truth
  // (useSettings reads storage only on mount, so we refresh on the event).
  useEffect(() => {
    const sync = () => {
      const next = readAutonomyMode();
      if (next !== settingsHook.settings.autonomyMode) {
        settingsHook.update("autonomyMode", next);
      }
    };
    window.addEventListener(AUTONOMY_CHANGED_EVENT, sync);
    return () => window.removeEventListener(AUTONOMY_CHANGED_EVENT, sync);
  }, [settingsHook]);

  return (
    <>
      <H1>Behavior</H1>
      <Card>
        <div style={{ fontSize: 13, color: "var(--ink-2)", marginBottom: 4 }}>Autonomy level</div>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 12, lineHeight: 1.5 }}>
          How much Vance does on its own. High-risk actions and payments always pause for approval, in every level.
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
          {modes.map((m) => {
            const selected = settingsHook.settings.autonomyMode === m.id;
            return (
            <button
              key={m.id}
              onClick={() => settingsHook.update("autonomyMode", m.id)}
              style={{
                textAlign: "left",
                padding: "10px 12px",
                background: selected ? "var(--autonomy-selected-bg, rgba(0,0,0,0.04))" : "var(--surface)",
                border: selected ? "1.5px solid var(--accent)" : "0.5px solid var(--border)",
                borderRadius: 8,
                cursor: "pointer",
              }}
            >
              <div style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>{m.label}</div>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>{m.hint}</div>
            </button>
            );
          })}
        </div>
        {settingsHook.settings.autonomyMode !== "ASK_ALWAYS" && (
          <div style={{ marginTop: 10, display: "flex", justifyContent: "flex-end" }}>
            <LimitHint
              intensity="moderate"
              reason="Auto-running levels act without pausing for each step, so they make more model calls and use your rate limit and budget faster."
            />
          </div>
        )}
      </Card>
      <Card>
        <Row label="High-risk approvals" hint="Always ask before destructive actions." control={
          <Toggle on={Boolean(settingsHook.settings.highRiskApproval)} onChange={(v) => settingsHook.update("highRiskApproval", v)} />
        } />
      </Card>
    </>
  );
}

/* ── Privacy ─────────────────────────────────────────────────────────────── */
function PrivacyTab() {
  return (
    <>
      <H1>Privacy</H1>
      <Card>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
          Your work, memory, and agents stay on this device. Telemetry is opt-in, and Vance never sells your data.
        </p>
      </Card>
    </>
  );
}

/* ── Privacy & local models (privacy-aware routing reflection) ───────────── */

// Small status dot — decorative, so it's aria-hidden; meaning lives in the text.
function StatusDot({ tone }: { tone: "on" | "off" | "warn" }) {
  const color = tone === "on" ? "var(--success, var(--ink))" : tone === "warn" ? "var(--warn, var(--ink-2))" : "var(--ink-3)";
  return <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0, display: "inline-block" }} />;
}

// A plain status row: dot + label + value. No interactive controls (read-only pass).
function StatusRow({ tone, label, value, hint }: { tone: "on" | "off" | "warn"; label: string; value: string; hint?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: "10px 0", borderBottom: "0.5px solid var(--border)", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, flex: 1, minWidth: 0 }}>
        <StatusDot tone={tone} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, color: "var(--ink)" }}>{label}</div>
          {hint && <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>{hint}</div>}
        </div>
      </div>
      <div style={{ fontSize: 13, color: "var(--ink-2)", textAlign: "right", flexShrink: 0 }}>{value}</div>
    </div>
  );
}

function LevelWord(level: string | undefined): string {
  if (level === "highly_sensitive") return "Highly sensitive";
  if (level === "private") return "Private";
  if (level === "normal") return "Normal";
  return level ? level : "—";
}

function PrivacyRoutingTab() {
  const { diagnostics, loading } = useDiagnostics();
  const { showDetail, mode } = useVanceMode();
  const pr = diagnostics?.privacy_routing;

  // Older backend (or routing flag absent) — calm "not available" state.
  if (!loading && !pr) {
    return (
      <>
        <H1>Privacy & local models</H1>
        <Card>
          <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
            Privacy-aware routing isn't available in this build. When it's on, Vance can keep private
            work on a local model and won't quietly send sensitive data to the cloud.
          </p>
        </Card>
      </>
    );
  }

  if (loading || !pr) {
    return (
      <>
        <H1>Privacy & local models</H1>
        <Card>
          <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>Checking privacy settings…</p>
        </Card>
      </>
    );
  }

  const enabled = Boolean(pr.enabled);
  const localReady = Boolean(pr.local_provider_available);
  const cloudPolicy = pr.cloud_fallback_policy === "block" ? "Blocked" : "Ask first";
  const recent = pr.recent ?? {};

  return (
    <>
      <H1>Privacy & local models</H1>

      <Card>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
          Vance can keep private work on a local model and won't quietly send sensitive data to the cloud.
        </p>
      </Card>

      <Card>
        <StatusRow
          tone={enabled ? "on" : "off"}
          label="Privacy protection"
          value={enabled ? "On" : "Off"}
        />
        <StatusRow
          tone="on"
          label="Default sensitivity"
          value={LevelWord(pr.default_level)}
        />
        <StatusRow
          tone={pr.cloud_fallback_policy === "block" ? "on" : "warn"}
          label="Cloud for private work"
          value={cloudPolicy}
          hint={pr.cloud_fallback_policy === "block" ? "Private work never falls back to the cloud." : "Vance asks before any cloud step on private work."}
        />
        <StatusRow
          tone="on"
          label="Highly-sensitive work"
          value="Always local"
        />
        <StatusRow
          tone={pr.secrets_never_to_cloud ? "on" : "warn"}
          label="Secrets"
          value={pr.secrets_never_to_cloud ? "Never sent to the cloud" : "Not enforced"}
        />
      </Card>

      {/* Local model readiness — honest about whether private work can stay local. */}
      <Card>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
          Local model
        </div>
        {localReady ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <StatusDot tone="on" />
            <span style={{ fontSize: 13, color: "var(--ink)" }}>A local model is ready.</span>
          </div>
        ) : (
          <div style={{ padding: "12px 14px", borderRadius: 8, border: "0.5px solid var(--border-2)", background: "var(--bg-2)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 6 }}>
              <StatusDot tone="warn" />
              <span style={{ fontSize: 13, color: "var(--ink)", fontWeight: 500 }}>No local model detected.</span>
            </div>
            <p style={{ margin: "0 0 6px", fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6 }}>
              Install Ollama and a tools-capable model to keep private work local.
            </p>
            <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6 }}>
              Until then, private tasks will be blocked or need your approval rather than silently going to the cloud.
            </p>
          </div>
        )}
      </Card>

      {/* Dev / Your Own — the machinery behind the plain rows. */}
      {showDetail && (
        <Card>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
            Detail · {mode === "your_own" ? "Your Own" : "Dev"}
          </div>
          <Row label="Active mode" control={<span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)" }}>{pr.active_mode ?? "—"}</span>} />
          <Row label="Default by mode" hint="simple · dev · your_own" control={
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)", textAlign: "right" }}>
              {`${pr.per_mode_defaults?.simple ?? "—"} · ${pr.per_mode_defaults?.dev ?? "—"} · ${pr.per_mode_defaults?.your_own ?? "—"}`}
            </span>
          } />
          <div style={{ marginTop: 12, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
            <Line k="classified" v={String(recent.classified ?? 0)} />
            <Line k="blocked" v={String(recent.blocked ?? 0)} />
            <Line k="routed_local" v={String(recent.routed_local ?? 0)} />
            <Line k="cloud_fallback_approved" v={String(recent.cloud_fallback_approved ?? 0)} />
          </div>
        </Card>
      )}

      <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6, marginTop: 4 }}>
        Privacy routing is configured by your mode and environment. Changing it from here is coming soon.
      </p>
    </>
  );
}

/* ── Voice gateway (read-only readiness reflection) ──────────────────────── */

// One numbered setup step. Plain text, calm hierarchy.
function SetupStep({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 10, padding: "7px 0", alignItems: "flex-start" }}>
      <span style={{
        flexShrink: 0,
        width: 18,
        height: 18,
        borderRadius: "50%",
        border: "0.5px solid var(--border-2)",
        color: "var(--ink-3)",
        fontSize: 11,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "var(--font-mono)",
      }}>{n}</span>
      <div style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, minWidth: 0 }}>{children}</div>
    </div>
  );
}

// A small monospace token (env var name / model id) — never a secret value.
function Tok({ children }: { children: React.ReactNode }) {
  return (
    <code style={{
      fontFamily: "var(--font-mono)",
      fontSize: 11,
      padding: "1px 5px",
      borderRadius: 4,
      background: "var(--bg-3)",
      color: "var(--ink-2)",
      wordBreak: "break-word",
    }}>{children}</code>
  );
}

// A safe-tag pill (from voice_safe_policy.allowed / .blocked). Tags only — never secrets.
function PolicyTag({ tone, label }: { tone: "allow" | "block"; label: string }) {
  return (
    <span style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      fontSize: 12,
      padding: "3px 10px",
      borderRadius: 999,
      border: "0.5px solid var(--border)",
      background: "var(--surface)",
      color: "var(--ink-2)",
    }}>
      <StatusDot tone={tone === "allow" ? "on" : "off"} />
      {label}
    </span>
  );
}

/* ── Computer use (beta) ─────────────────────────────────────────────────────
 * Honest, server-gated. The whole feature is OFF unless the backend turns on
 * VANCE_DESKTOP_OPERATOR_BETA and a model is configured. We report exactly which
 * gate is open, how to open the others (env), and surface every proposed action
 * for approval with its annotated screenshot. Ochre appears only on approvals.
 */
function ComputerUseTab() {
  const op = useDesktopOperator();
  const { mode } = useVanceMode();
  const status = op.status;

  // Map the honest state to a one-line meaning + status tone.
  const stateLine = (() => {
    if (!status || !status.available) {
      return { tone: "off" as const, value: "Not available", line: "Computer use is not wired on this build." };
    }
    switch (status.state) {
      case "enabled":
        return { tone: "on" as const, value: "On", line: "Computer use is on. Every action is proposed for your approval first." };
      case "needs_model":
        return { tone: "warn" as const, value: "Needs a model", line: "The beta is on, but Vance has no model to plan actions with yet." };
      case "beta_disabled":
        return { tone: "off" as const, value: "Off", line: "The computer-use beta is off on this machine." };
      default:
        return { tone: "off" as const, value: "Not available", line: "Computer use is not available right now." };
    }
  })();

  return (
    <>
      <H1>Computer use</H1>

      <Card>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
          Computer use lets Vance see and drive your desktop, opening apps, clicking, and typing for you.
          It is a beta and it is off unless this machine turns it on. Nothing ever runs without your approval.
        </p>
        <div style={{ marginTop: 12 }}>
          <LimitHint
            intensity="heavy"
            reason="Computer use plans each step with the model and re-reads the screen as it goes, so it makes many model calls and uses your rate limit and budget faster."
          />
        </div>
      </Card>

      {/* Status: words carry the meaning; the dot only echoes it. */}
      <Card>
        <StatusRow
          tone={stateLine.tone}
          label="Computer use (beta)"
          value={stateLine.value}
          hint={stateLine.line}
        />
        <StatusRow
          tone={status?.beta_enabled ? "on" : "off"}
          label="Server beta flag"
          value={status?.beta_enabled ? "On" : "Off"}
          hint="Set by this machine, never from the app."
        />
        <StatusRow
          tone={status?.model_ready ? "on" : "warn"}
          label="Model"
          value={status?.model_ready ? "Ready" : "Not set"}
          hint="A model is needed to plan each action."
        />
        <StatusRow
          tone={status?.visibility === "annotated" ? "on" : status?.visibility === "silent" ? "warn" : "off"}
          label="Visibility"
          value={
            status?.visibility === "annotated" ? "Annotated"
            : status?.visibility === "silent" ? "Silent"
            : "Unknown"
          }
          hint={
            status?.visibility === "annotated"
              ? "Runs are shown on screen with the action marked."
              : status?.visibility === "silent"
              ? "Runs happen without an on-screen overlay. Approvals still gate every action."
              : "This build did not report a visibility mode."
          }
        />
      </Card>

      {/* How to enable, env-driven, only shown when a gate is closed. */}
      {(!status?.available || status.state !== "enabled") && (
        <Card>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 8 }}>
            How to enable
          </div>
          <SetupStep n={1}>
            Turn on the beta on this machine, env <Tok>VANCE_DESKTOP_OPERATOR_BETA=1</Tok>, then restart Vance.
          </SetupStep>
          <SetupStep n={2}>
            Make sure a model is set up. Add a model key under <Tok>Models</Tok>, or use a free local one.
          </SetupStep>
          <SetupStep n={3}>
            Reopen this page. When both gates are open, computer use reads <Tok>On</Tok> and actions can be proposed.
          </SetupStep>
        </Card>
      )}

      {/* Proposed actions awaiting approval. Each carries its annotated shot. */}
      <div style={{ marginTop: 16 }}>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
          Pending approvals
        </div>
        {op.proposals.length === 0 ? (
          <Card>
            <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0, lineHeight: 1.6 }}>
              {op.loading
                ? "Checking for proposed actions…"
                : "No actions are waiting. When Vance proposes a desktop action, it shows up here for your approval, with a screenshot of where it intends to act."}
            </p>
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {op.proposals.map((p) => (
              <OperatorApprovalCard
                key={p.id}
                proposal={p}
                onApprove={op.approve}
                onReject={op.reject}
                onResolved={(verb, result) => {
                  if (verb === "approve") {
                    toast(result.ok ? "Approved." : (result.detail || "Could not approve."), { type: result.ok ? "success" : "error" });
                  } else {
                    toast("Rejected.", { type: "default" });
                  }
                }}
              />
            ))}
          </div>
        )}
      </div>

      {op.error && (
        <p style={{ fontSize: 12, color: "var(--error)", margin: "12px 2px 0", lineHeight: 1.5 }}>
          {op.error}
        </p>
      )}

      {/* Dev/Your-own builds get the plain reassurance line; simple mode stays clean. */}
      {mode !== "simple" && (
        <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "16px 2px 0", lineHeight: 1.5 }}>
          Computer use can never pay, send, or act unattended. Every action defers to your approval.
        </p>
      )}
    </>
  );
}

function VoiceGatewayTab() {
  const { diagnostics, loading } = useDiagnostics();
  const { showDetail, mode } = useVanceMode();
  const vg = diagnostics?.voice_gateway;

  // Older backend (or voice gateway absent) — calm "not available" state.
  if (!loading && !vg) {
    return (
      <>
        <H1>Voice gateway</H1>
        <Card>
          <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
            The voice gateway isn't available in this build. When it's on, Vance can act as the brain
            behind a phone or voice agent (e.g. ElevenLabs) through an OpenAI-compatible endpoint.
          </p>
        </Card>
      </>
    );
  }

  if (loading || !vg) {
    return (
      <>
        <H1>Voice gateway</H1>
        <Card>
          <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>Checking voice gateway…</p>
        </Card>
      </>
    );
  }

  const enabled = Boolean(vg.enabled);
  const apiOn = Boolean(vg.api_server_enabled);
  const authSet = Boolean(vg.auth_configured);
  const urlSet = Boolean(vg.external_url_configured);
  const elevenReady = Boolean(vg.elevenlabs_ready);
  const allowed = vg.voice_safe_policy?.allowed ?? [];
  const blocked = vg.voice_safe_policy?.blocked ?? [];

  return (
    <>
      <H1>Voice gateway</H1>

      <Card>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
          Connect Vance to a voice agent. Vance can act as the brain behind a phone/voice agent
          (e.g. ElevenLabs) through an OpenAI-compatible endpoint.
        </p>
        <div style={{ marginTop: 12 }}>
          <LimitHint
            intensity="moderate"
            reason="Every spoken turn is another model call, so an active voice agent uses your rate limit and budget faster."
          />
        </div>
      </Card>

      {/* Status — words carry the meaning; dots are decorative. Never a key. */}
      <Card>
        <StatusRow
          tone={enabled ? "on" : "off"}
          label="Voice gateway"
          value={enabled ? "On" : "Off"}
        />
        <StatusRow
          tone={apiOn ? "on" : "off"}
          label="API server"
          value={apiOn ? "On" : "Off"}
        />
        <StatusRow
          tone={authSet ? "on" : "warn"}
          label="Auth key"
          value={authSet ? "Set" : "Not set"}
          hint="Stored as an environment variable — its value is never shown here."
        />
        <StatusRow
          tone={urlSet ? "on" : "warn"}
          label="Public URL"
          value={urlSet ? "Configured" : "Not configured"}
        />
        <StatusRow
          tone={elevenReady ? "on" : "off"}
          label="ElevenLabs"
          value={elevenReady ? "Ready" : "Not ready"}
        />
      </Card>

      {/* Setup steps — plain, numbered, env-driven. */}
      <Card>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 8 }}>
          Setup
        </div>
        <SetupStep n={1}>
          Enable the API server and set an auth key — env <Tok>VANCE_API_SERVER_ENABLED=1</Tok>,
          {" "}<Tok>VANCE_API_SERVER_KEY=…</Tok>.
        </SetupStep>
        <SetupStep n={2}>
          Expose Vance over a public HTTPS URL.{vg.ngrok_required ? " Use ngrok for local dev." : " ngrok works for local dev."}
        </SetupStep>
        <SetupStep n={3}>
          In ElevenLabs, add a Custom LLM: Server URL = your-public-url + <Tok>/v1</Tok>,
          {" "}Model ID = <Tok>vance</Tok>, secret = your auth key.
        </SetupStep>
        <SetupStep n={4}>
          A Twilio or phone number is optional, and can come later.
        </SetupStep>
      </Card>

      {/* What voice can / cannot do — safe tags only. */}
      <Card>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
          What voice can do
        </div>
        {allowed.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
            {allowed.map((t) => <PolicyTag key={`a-${t}`} tone="allow" label={t} />)}
          </div>
        ) : (
          <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "0 0 14px" }}>No voice-safe actions configured.</p>
        )}
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
          What voice cannot do
        </div>
        {blocked.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 12 }}>
            {blocked.map((t) => <PolicyTag key={`b-${t}`} tone="block" label={t} />)}
          </div>
        ) : (
          <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "0 0 12px" }}>—</p>
        )}
        <p style={{ fontSize: 12, color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
          Voice can never bypass approvals, send on its own, run shell, expose secrets, or make payments.
          Tools are not executed over voice yet.
        </p>
      </Card>

      {/* Dev / Your Own — live session counters behind the plain rows. */}
      {showDetail && (
        <Card>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 10 }}>
            Detail · {mode === "your_own" ? "Your Own" : "Dev"}
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)" }}>
            <Line k="active_sessions" v={String(vg.active_sessions ?? 0)} />
            <Line k="sessions_with_approval" v={String(vg.sessions_with_approval ?? 0)} />
            <Line k="tools_executed_via_voice" v={String(Boolean(vg.tools_executed_via_voice))} />
            <Line k="phone_number_configured" v={String(Boolean(vg.phone_number_configured))} />
            <Line k="secrets_exposed" v={String(Boolean(vg.secrets_exposed))} />
          </div>
        </Card>
      )}

      <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6, marginTop: 4 }}>
        Do not paste your auth key or any secret into chat. Set it as an environment variable.
      </p>
    </>
  );
}

/* ── Connections ─────────────────────────────────────────────────────────── */
type ServiceCategory = "Productivity" | "Communication" | "Developer" | "Coming soon";
interface Service {
  id: string;
  name: string;
  category: ServiceCategory;
  Icon: React.ComponentType<{ size?: number; stroke?: number; style?: React.CSSProperties }>;
  comingSoon?: boolean;
}
const SERVICES: Service[] = [
  { id: "gmail",    name: "Gmail",            category: "Communication", Icon: IconMail },
  { id: "calendar", name: "Google Calendar",  category: "Productivity",  Icon: IconCalendar },
  { id: "browser",  name: "Browser session",  category: "Productivity",  Icon: IconWorld },
  { id: "notion",   name: "Notion",           category: "Productivity",  Icon: IconBrandNotion, comingSoon: true },
  { id: "slack",    name: "Slack",            category: "Communication", Icon: IconBrandSlack,  comingSoon: true },
  { id: "github",   name: "GitHub",           category: "Developer",     Icon: IconBrandGithub, comingSoon: true },
];

function ConnectionsTab({ google }: { google: ReturnType<typeof useGoogle> }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [hasAttempted, setHasAttempted] = useState(false);
  function isConnected(s: Service): boolean {
    if (s.comingSoon) return false;
    if (s.id === "gmail" || s.id === "calendar") return google.googleConnected;
    return false;
  }
  function disconnect(s: Service) {
    if (s.id === "gmail" || s.id === "calendar") void google.onDisconnectGoogle();
  }
  function connect(s: Service) {
    if (s.id === "gmail" || s.id === "calendar") {
      setHasAttempted(true);
      void google.onConnectGoogle();
    } else if (s.id === "browser") {
      toast("Browser session: coming soon.");
    }
  }
  // Translate raw error shapes into calm, honest, actionable copy so we never
  // render [object Object] or a cryptic OAuth/network string.
  const FRIENDLY_FALLBACK = "We couldn't finish connecting. Give it a moment and try again.";
  const sanitize = (s: string): string => {
    if (s === "[object Object]" || /^\[object\s/.test(s)) return FRIENDLY_FALLBACK;
    if (/popup|window closed|cancel/i.test(s)) return "Sign-in was closed before it finished. Try Connect again.";
    if (/network|fetch|connect|unreachable|refused/i.test(s)) return "Couldn't reach the sign-in service. Check your connection and try again.";
    if (/denied|access|scope|permission/i.test(s)) return "Vance needs permission to continue. Try Connect again and allow access.";
    if (/expired|token|invalid_grant/i.test(s)) return "That sign-in expired. Connect again to refresh it.";
    return s;
  };
  const errMsg: string | null = (() => {
    if (!google.googleError) return null;
    if (typeof google.googleError === "string") return sanitize(google.googleError);
    const err = google.googleError as unknown;
    if (err && typeof err === "object") {
      const e = err as Record<string, unknown>;
      if (typeof e.message === "string") return sanitize(e.message);
      if (typeof e.error === "string") return sanitize(e.error);
      if (typeof e.error_description === "string") return sanitize(e.error_description);
    }
    return FRIENDLY_FALLBACK;
  })();
  const displayError = hasAttempted ? errMsg : null;

  // Order: live + connectable services first, "coming soon" last. Grouped by
  // category so the list has rhythm instead of one flat run of rows.
  const ORDER: ServiceCategory[] = ["Communication", "Productivity", "Developer", "Coming soon"];
  const grouped = ORDER.map((cat) => ({
    cat,
    items: SERVICES.filter((s) => (cat === "Coming soon" ? s.comingSoon : !s.comingSoon && s.category === cat)),
  })).filter((g) => g.items.length > 0);

  const connectedCount = SERVICES.filter((s) => isConnected(s)).length;

  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 6 }}>
        <H1>Connections</H1>
        <button onClick={() => setModalOpen(true)} className="v-btn v-btn--primary v-focus">
          Add connection
          <span className="v-btn-icon"><IconArrowRight size={15} stroke={1.75} /></span>
        </button>
      </div>
      <p style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.6, margin: "0 0 20px", maxWidth: "60ch" }}>
        Services Vance can read from and act on, with your approval.{" "}
        {connectedCount > 0 ? `${connectedCount} connected.` : "Nothing connected yet."}
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        {grouped.map((g) => (
          <div key={g.cat}>
            <div className="v-section-label" style={{ fontSize: 14, marginBottom: 10 }}>{g.cat}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {g.items.map((s) => (
                <ServiceCard
                  key={s.id}
                  service={s}
                  connected={isConnected(s)}
                  onConnect={() => connect(s)}
                  onDisconnect={() => disconnect(s)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      {displayError && <p style={{ fontSize: 12, color: "var(--error)", marginTop: 12 }}>{displayError}</p>}
      {modalOpen && <AddConnectionModal onClose={() => setModalOpen(false)} google={google} onAttempt={() => setHasAttempted(true)} />}
    </>
  );
}

function ServiceCard({ service, connected, onConnect, onDisconnect }: { service: Service; connected: boolean; onConnect: () => void; onDisconnect: () => void }) {
  const { Icon } = service;
  const canConnect = service.id === "gmail" || service.id === "calendar" || service.id === "browser";
  const soon = Boolean(service.comingSoon);
  const [hover, setHover] = useState(false);

  // State word: connected (green affirmation) / not connected / coming soon.
  // Monochrome interaction — this is not a trust moment, so no ochre anywhere.
  const statusNode = soon ? (
    <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)" }}>Coming soon</span>
  ) : connected ? (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--success)" }}>
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, background: "var(--success)", boxShadow: "0 0 0 3px var(--success-bg)" }} />
      Connected
    </span>
  ) : (
    <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)" }}>Not connected</span>
  );

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "13px 15px",
        background: "var(--surface)",
        border: "0.5px solid var(--border)",
        borderColor: hover && !soon ? "var(--border-2)" : "var(--border)",
        borderRadius: "var(--r-card)",
        opacity: soon ? 0.72 : 1,
        boxShadow: hover && !soon ? "var(--shadow-1)" : "none",
        transition: "border-color var(--dur-1) var(--ease), box-shadow var(--dur-2) var(--ease), transform var(--dur-1) var(--ease)",
        transform: hover && !soon ? "translateY(-1px)" : "translateY(0)",
      }}
    >
      {/* Icon tile — tinted surface, connected ones catch a hairline ink ring. */}
      <div style={{
        width: 40, height: 40, borderRadius: 10, flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "var(--bg-3)",
        border: connected ? "0.5px solid var(--ink-4)" : "0.5px solid var(--border)",
      }}>
        <Icon size={20} stroke={1.5} style={{ color: connected ? "var(--ink)" : "var(--ink-2)" }} />
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: "var(--font-ui)", fontWeight: 500, fontSize: 14, color: "var(--ink)" }}>{service.name}</div>
        <div style={{ marginTop: 3 }}>{statusNode}</div>
      </div>

      {soon ? (
        <span className="v-eyebrow" style={{ fontSize: 9.5, padding: "3px 9px", borderRadius: 999, background: "var(--bg-3)", color: "var(--ink-4)" }}>Soon</span>
      ) : connected ? (
        <button onClick={onDisconnect} className="v-btn v-btn--ghost v-btn--sm v-focus">Disconnect</button>
      ) : canConnect ? (
        <button onClick={onConnect} className="v-btn v-btn--primary v-btn--sm v-focus">
          Connect
          <span className="v-btn-icon"><IconArrowRight size={14} stroke={1.75} /></span>
        </button>
      ) : null}
    </div>
  );
}

function AddConnectionModal({ onClose, google, onAttempt }: { onClose: () => void; google: ReturnType<typeof useGoogle>; onAttempt?: () => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"All" | ServiceCategory>("All");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const filtered = SERVICES.filter((s) => {
    if (filter !== "All" && s.category !== filter) return false;
    if (!query.trim()) return true;
    return s.name.toLowerCase().includes(query.toLowerCase());
  });

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="ghost-scale-in"
        style={{
          width: 520,
          maxWidth: "100%",
          background: "var(--surface)",
          borderRadius: 14,
          padding: 24,
          border: "0.5px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
          <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", margin: 0 }}>Add a connection</h2>
          <button onClick={onClose} aria-label="Close" data-tip="Close" className="v-icon-btn v-tip v-focus">
            <IconX size={18} stroke={1.5} />
          </button>
        </div>

        <div style={{ position: "relative", marginBottom: 12 }}>
          <IconSearch size={16} stroke={1.5} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--ink-3)", pointerEvents: "none" }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search services..."
            className="v-input v-focus"
            style={{ paddingLeft: 36 }}
            autoFocus
          />
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
          {(["All", "Productivity", "Communication", "Developer", "Coming soon"] as const).map((cat) => (
            <button
              key={cat}
              onClick={() => setFilter(cat)}
              style={{
                padding: "4px 12px",
                borderRadius: 999,
                border: "0.5px solid var(--border)",
                background: filter === cat ? "var(--ink)" : "transparent",
                color: filter === cat ? "var(--bg)" : "var(--ink-2)",
                fontSize: 12,
                cursor: "pointer",
                fontFamily: "var(--font-ui)",
              }}
            >
              {cat}
            </button>
          ))}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {filtered.map((s) => {
            const { Icon } = s;
            const connected = !s.comingSoon && (s.id === "gmail" || s.id === "calendar") && google.googleConnected;
            return (
              <div key={s.id} style={{
                padding: 12,
                background: "var(--bg-3)",
                border: "0.5px solid var(--border)",
                borderRadius: 10,
                display: "flex",
                flexDirection: "column",
                gap: 6,
                alignItems: "flex-start",
              }}>
                <Icon size={20} stroke={1.5} style={{ color: "var(--ink-2)" }} />
                <div style={{ fontSize: 12, fontWeight: 500, color: "var(--ink)" }}>{s.name}</div>
                {s.comingSoon ? (
                  <span style={{ fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.04em", textTransform: "uppercase" }}>Coming soon</span>
                ) : connected ? (
                  <span style={{ fontSize: 10, color: "var(--success)" }}>Connected</span>
                ) : (
                  <button
                    onClick={() => {
                      if (s.id === "gmail" || s.id === "calendar") {
                        onAttempt?.();
                        toast("Opening Google sign-in…");
                        void google.onConnectGoogle();
                      }
                    }}
                    className="v-btn v-btn--primary v-btn--sm v-focus"
                    style={{ marginTop: 4 }}
                  >
                    Add
                    <span className="v-btn-icon"><IconArrowRight size={13} stroke={1.75} /></span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ── Permissions ─────────────────────────────────────────────────────────── */
function PermissionsTab({ settingsHook }: { settingsHook: ReturnType<typeof useSettings> }) {
  const { settings, update } = settingsHook;
  return (
    <>
      <H1>Permissions</H1>
      <Card>
        <Row label="Visible browser" hint="Show the browser window when Vance browses." control={
          <Toggle on={Boolean(settings.visibleBrowser)} onChange={(v) => update("visibleBrowser", v)} />
        } />
        <Row label="Desktop control" hint="Allow desktop automation." control={
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <LimitHint
              intensity="moderate"
              reason="Desktop automation plans and checks each action with the model, so it makes more model calls and uses your rate limit and budget faster."
            />
            <Toggle on={Boolean(settings.desktopControl)} onChange={(v) => update("desktopControl", v)} />
          </div>
        } />
        <Row label="High-risk approvals" hint="Always ask before destructive actions." control={
          <Toggle on={Boolean(settings.highRiskApproval)} onChange={(v) => update("highRiskApproval", v)} />
        } />
      </Card>
    </>
  );
}

/* ── Accessibility ───────────────────────────────────────────────────────── */
function AccessibilityTab({ settingsHook }: { settingsHook: ReturnType<typeof useSettings> }) {
  const a11y = settingsHook.settings.accessibility;
  return (
    <>
      <H1>Accessibility</H1>
      <Card>
        <Row label="Reduced motion" control={
          <Toggle on={Boolean(a11y?.reducedMotion)} onChange={(v) => settingsHook.updateAccessibility("reducedMotion", v)} />
        } />
        <Row label="High contrast" control={
          <Toggle on={a11y?.highContrast === "high"} onChange={(v) => settingsHook.updateAccessibility("highContrast", v ? "high" : "default")} />
        } />
        <Row label="Text size" control={
          <Dropdown
            ariaLabel="Font size"
            value={a11y?.fontScale ?? "default"}
            options={[
              { value: "default", label: "Default" },
              { value: "large", label: "Large" },
              { value: "x-large", label: "Extra large" },
            ]}
            onChange={(v) => settingsHook.updateAccessibility("fontScale", v as "default" | "large" | "x-large")}
            menuWidth={170}
            align="right"
            triggerClassName="v-input"
            triggerStyle={{ display: "inline-flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 150, cursor: "pointer" }}
          />
        } />
      </Card>

      <VoiceProviderSection />
    </>
  );
}

/* ── Voice provider (Local vs optional Voicebox) ──────────────────────────────
 * The active provider is set server-side via VANCE_VOICE_PROVIDER and reported
 * by /api/v3/voice/status, so the selector REFLECTS the real active provider
 * (we never fabricate a "connected" state). Local is the default and fallback.
 * Picking Voicebox surfaces honest setup guidance; switching the live provider
 * is a configuration step, not a client toggle. House style: no em dashes;
 * ochre stays trust-only, so connected uses the neutral success dot. */
function VoiceProviderSection() {
  const { status, loading } = useVoiceStatus();
  // Reflect the backend-reported provider; default to local until status loads.
  const provider = status?.provider ?? "local";
  const isVoicebox = provider === "voicebox";
  const reachable = Boolean(status?.voicebox_reachable);
  const url = status?.voicebox_url || status?.voicebox?.url || "";
  const hint =
    status?.setup_hint ||
    status?.voicebox?.setup_hint ||
    "Install and run Voicebox (voicebox.sh), then it will connect automatically.";

  return (
    <>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 9.5, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--ink-3)", margin: "8px 0 10px 2px" }}>
        Voice
      </div>
      <Card>
        <Row
          label="Voice provider"
          hint="Local uses Vance's built-in speech. Voicebox is an optional local voice studio you install and run separately."
          control={
            <Dropdown
              ariaLabel="Voice provider"
              value={provider}
              options={[
                { value: "local", label: "Local" },
                { value: "voicebox", label: "Voicebox" },
              ]}
              onChange={() => { /* provider is set via configuration, reflected from the backend */ }}
              menuWidth={180}
              align="right"
              triggerClassName="v-input"
              triggerStyle={{ display: "inline-flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 150, cursor: "pointer" }}
            />
          }
        />

        {/* Live Voicebox status — words carry the meaning. */}
        {isVoicebox ? (
          <StatusRow
            tone={reachable ? "on" : "warn"}
            label="Voicebox"
            value={loading ? "Checking…" : reachable ? "Connected" : "Needs setup"}
            hint={
              loading
                ? undefined
                : reachable
                  ? (url ? `Connected at ${url}.` : "Connected.")
                  : `Needs setup: install and run Voicebox (voicebox.sh).`
            }
          />
        ) : (
          <StatusRow
            tone="off"
            label="Voicebox"
            value="Not selected"
            hint="Local voice is active. Set the voice provider to Voicebox in configuration to use it."
          />
        )}
      </Card>

      {isVoicebox && !reachable && !loading && (
        <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6, margin: "0 0 4px 2px" }}>
          {hint}
        </p>
      )}
    </>
  );
}

/* ── Account ─────────────────────────────────────────────────────────────── */
function AccountTab() {
  const handleSignOut = async () => {
    try {
      const { supabase } = await import("../../supabase");
      await supabase.auth.signOut();
      window.location.reload();
    } catch {/* noop */}
  };
  let email: string | null = null;
  try {
    const raw = localStorage.getItem("ghost:auth:session");
    if (raw) email = (JSON.parse(raw) as { user?: { email?: string } })?.user?.email ?? null;
  } catch { /* noop */ }
  return (
    <>
      <H1>Account</H1>
      <Card>
        {email && <div style={{ fontSize: 13, color: "var(--ink-2)", marginBottom: 10 }}>Signed in as <strong style={{ color: "var(--ink)", fontWeight: 500 }}>{email}</strong></div>}
        <div style={{ display: "inline-flex", padding: "2px 8px", fontSize: 10, color: "var(--ink-2)", border: "0.5px solid var(--border)", borderRadius: 999, letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 16 }}>
          Beta access
        </div>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 16 }}>
          Your local data stays on this device. Sign out clears the session.
        </p>
        <button onClick={handleSignOut} className="v-btn v-btn--ghost v-focus">Sign out</button>
      </Card>
    </>
  );
}

/* ── About ───────────────────────────────────────────────────────────────── */
function AboutTab() {
  return (
    <>
      <H1>About</H1>
      <Card>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 22, color: "var(--ink)", marginBottom: 8 }}>Vance</div>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 12, textWrap: "pretty" }}>
          Vance is your personal work automation OS. You describe what you want done, and Vance builds and runs a small team of AI agents that do the work across your computer, with you in control.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 10, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>What it does for you.</span> Most AI tools answer a question and stop. The actual work still lands on you: opening the browser, drafting the email, comparing options, scheduling the follow-up, remembering what you decided. Vance does those steps for you.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 10, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>It takes action, not just talks.</span> Vance runs browser and tool work, prepares emails and actions for you, breaks big goals into steps, and keeps track across sessions. Every run leaves a receipt, so you can see exactly what it did.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 10, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>You set how much it does on its own.</span> Vance runs safe, reversible steps freely and pauses to ask before anything risky. It prepares emails, plans, and actions for your review and never sends or commits on its own. Vance has no way to make payments.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 10, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>Private work stays private.</span> When a task looks sensitive, like your files, finances, messages, profile, or secrets, Vance keeps it on a local model, asks before any cloud step, and always tells you which model ran. Your credentials never leave your machine.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 10, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>You approve what it remembers.</span> Vance saves only what you approve and shows it to you openly. Every run leaves a receipt with what happened, the evidence, and any draft it prepared.
        </p>
        <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.6, marginBottom: 12, textWrap: "pretty" }}>
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>Three modes.</span> <span style={{ fontWeight: 500, color: "var(--ink-2)" }}>Simple</span> is the everyday view: tell Vance what you want and follow the work. <span style={{ fontWeight: 500, color: "var(--ink-2)" }}>Dev</span> shows the routing, tools, and diagnostics underneath. <span style={{ fontWeight: 500, color: "var(--ink-2)" }}>Your Own</span> tunes autonomy, privacy, personalization, and how much detail you see.
        </p>
        <p style={{ fontSize: 11, color: "var(--ink-3)", fontFamily: "var(--font-mono)" }}>
          v3 · beta
        </p>
      </Card>
    </>
  );
}



