/**
 * TrustCenterView - "What Vance is allowed to do, and what it has done."
 *
 * Safety hub layout:
 *   - Readiness rings (core / automation / privacy / voice) from GET /api/v3/readiness
 *   - Setup checklist from GET /api/v3/diagnostics runtime.setup_checklist
 *   - Fix-it buttons (reconnect, gateway-restart, refresh) on real endpoints only
 *   - Privacy-routing card from diagnostics.privacy_routing
 *   - Blocked-actions card (payments / destructive / sends)
 *   - 3 plain-language trust promises
 *   - Technical detail panel (Dev / Your-Own modes only)
 *
 * Endpoints used:
 *   GET  /api/v3/readiness          (public)
 *   GET  /api/v3/diagnostics        (public)
 *   GET  /api/v3/openclaw/status    (JWT)
 *   GET  /api/v3/openclaw/tools-surface (JWT)
 *   POST /api/v3/openclaw/reconnect     (JWT) - fix-it button
 *   POST /api/v3/openclaw/gateway-restart (JWT) - fix-it button
 *
 * Owned file. Do not edit App.tsx, src/index.css, electron/*, or other views.
 */

import { useCallback, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { ScrollArea } from "../ui/ScrollArea";
import { useDiagnostics } from "../../hooks/useDiagnostics";
import { usePendingApprovals } from "../../hooks/usePendingApprovals";
import { useMemoryInbox } from "../../hooks/useMemoryInbox";
import { useReadiness, type ReadinessStatus, type ReadinessItem } from "../../hooks/useReadiness";
import { useDoctorActions } from "../../hooks/useDoctorActions";
import { useVanceMode } from "../../hooks/useVanceMode";
import { ModeSwitch } from "../ui/ModeSwitch";
import { toast } from "../../lib/uiEvents";
import { BACKEND_BASE_URL } from "../../lib/backendConfig";
import { supabase } from "../../supabase";

/* ── section taxonomy ───────────────────────────────────────────────────── */

type Section = "core" | "intelligence" | "automation" | "optional";

const SECTION_BY_KEY: Record<string, Section> = {
  openclaw_gateway: "core", openclaw_ws: "core", browser_mcp: "core",
  receipts: "core", payment_guard: "core",
  vance_mode: "intelligence", provider_policy: "intelligence",
  memory: "intelligence", memory_recall: "intelligence", local_eco: "intelligence",
  scheduler: "automation", web_search: "automation", skills: "automation",
  orchestrator: "automation", session_search: "automation", skill_layer: "automation",
  draft_email: "optional",
};

const SECTION_META: Record<Section, { label: string; blurb: string }> = {
  core: { label: "Core", blurb: "The runtime Vance needs to do real work." },
  intelligence: { label: "Intelligence", blurb: "How Vance thinks, routes, and remembers." },
  automation: { label: "Automation", blurb: "Skills, search, scheduling, multi-step work." },
  optional: { label: "Optional setup", blurb: "Connect more when you want more." },
};

function sectionOf(item: ReadinessItem): Section {
  return SECTION_BY_KEY[item.key]
    ?? (item.category === "intelligence" ? "intelligence"
      : item.category === "product" ? "optional" : "core");
}

const STATUS_WORD: Record<ReadinessStatus, string> = {
  ready: "Ready", warn: "Needs setup", blocked: "Action needed",
};

/* ── auth helper ─────────────────────────────────────────────────────────── */

async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
  } catch { /* anon */ }
  return {};
}

/* ── ring math ───────────────────────────────────────────────────────────── */

interface RingData {
  label: string;
  ready: number;
  total: number;
  blocked: boolean;
}

function computeRings(
  items: ReadinessItem[],
  privacyEnabled: boolean | undefined,
  voiceEnabled: boolean | undefined,
): RingData[] {
  const cats: Record<string, ReadinessItem[]> = { core: [], automation: [], intelligence: [] };
  for (const i of items) {
    const s = sectionOf(i);
    if (s === "core" || s === "automation" || s === "intelligence") {
      cats[s].push(i);
    }
  }

  const ringFor = (key: keyof typeof cats, label: string): RingData => {
    const arr = cats[key];
    const ready = arr.filter((i) => i.status === "ready").length;
    const blocked = arr.some((i) => i.status === "blocked");
    return { label, ready, total: arr.length, blocked };
  };

  return [
    ringFor("core", "Core"),
    ringFor("automation", "Automation"),
    {
      label: "Privacy",
      ready: privacyEnabled ? 1 : 0,
      total: 1,
      blocked: false,
    },
    {
      label: "Voice",
      ready: voiceEnabled ? 1 : 0,
      total: 1,
      blocked: false,
    },
  ];
}

/* ── main view ───────────────────────────────────────────────────────────── */

export function TrustCenterView(): ReactElement {
  const { diagnostics, openclaw, toolsSurface, loading, error, refresh } = useDiagnostics();
  const approvals = usePendingApprovals();
  const memory = useMemoryInbox();
  const product = useReadiness();
  const doctor = useDoctorActions();
  const { showDetail } = useVanceMode();

  const recheckAll = useCallback(async () => {
    await refresh();
    await product.refresh();
  }, [refresh, product]);

  const r = product.readiness;
  const items = r?.items ?? [];
  const needsAction = useMemo(() => items.filter((i) => i.status !== "ready"), [items]);
  const grouped = useMemo(() => {
    const g: Record<Section, ReadinessItem[]> = { core: [], intelligence: [], automation: [], optional: [] };
    for (const i of items) g[sectionOf(i)].push(i);
    return g;
  }, [items]);

  const runtime = (diagnostics as unknown as { runtime?: Record<string, unknown> })?.runtime ?? {};
  const privacyRouting = diagnostics?.privacy_routing
    ?? (runtime.privacy_routing as NonNullable<typeof diagnostics>['privacy_routing'] | undefined);
  const voiceGateway = diagnostics?.voice_gateway
    ?? (runtime.voice_gateway as NonNullable<typeof diagnostics>['voice_gateway'] | undefined);
  const setupChecklist = (runtime.setup_checklist ?? []) as Array<{ key: string; severity: string; message: string }>;

  const memPending = memory.pendingEndpoint ? null : memory.items.filter((m) => m.status === "pending").length;
  const apprCount = approvals.error ? null : approvals.approvals.length;
  const paymentBlocked = diagnostics?.payment_policy?.execution_enabled === false;

  const rings = useMemo(() => computeRings(
    items,
    privacyRouting?.enabled,
    voiceGateway?.enabled,
  ), [items, privacyRouting?.enabled, voiceGateway?.enabled]);

  // Honest Doctor banner. "Ready to run real tasks" only when a model key is
  // configured (provider item ready) AND the gateway is live. Otherwise we say
  // plainly that free local + native actions work now and a key unlocks more.
  const doctorState = useMemo(() => {
    // The honest "is a key configured" signal is the model_key probe
    // (readiness.py _model_key): ready = a BYOK key is present, warn = none set.
    // provider_policy is hardcoded ready, so it must NOT gate this banner.
    const providerReady = items.some(
      (i) => i.key === "model_key" && i.status === "ready",
    );
    const gatewayLive = items.some(
      (i) => (i.key === "openclaw_gateway" || i.key === "openclaw_ws") && i.status === "ready",
    );
    const ready = providerReady && gatewayLive;
    return {
      ready,
      banner: ready
        ? "Ready to run real tasks. A model key is configured and the gateway is live."
        : "Free local and native actions work now. Add a model key for real tasks.",
    };
  }, [items]);

  const headline = !r
    ? (product.loading ? "checking what's ready" : "readiness unavailable")
    : r.demoable
      ? `${r.summary.ready} live${r.summary.warn ? ` · ${r.summary.warn} optional` : ""}`
      : `${r.core_blocked.length} core item${r.core_blocked.length === 1 ? "" : "s"} to start`;

  // Simple mode gets a calm, human page. The full diagnostics console below is
  // gated to Dev / Your-Own (showDetail). A model key is the single next step
  // that unlocks real (non-local) work; we read the honest model_key probe.
  const modelKeyReady = items.some((i) => i.key === "model_key" && i.status === "ready");

  if (!showDetail) {
    return (
      <SimpleTrustView
        modelKeyReady={modelKeyReady}
        loading={product.loading}
        readinessAvailable={!!r}
      />
    );
  }

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <TrustStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Trust</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <ModeSwitch />
              <button
                onClick={() => {
                  void refresh();
                  approvals.refresh();
                  void memory.refresh();
                  void product.refresh();
                  toast("Refreshing trust status...");
                }}
                className="v-icon-btn v-tip v-focus"
                aria-label="Refresh trust status"
                data-tip="Refresh trust status"
              >
                <span className="v-icon-glyph"><RefreshGlyph spinning={loading} /></span>
              </button>
            </div>
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "16ch",
          }}>
            What Vance is allowed to do, and what it has done.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0" }}>
            Vance handles the work. You approve the risk.{" "}
            <span style={{ color: "var(--ink-3)" }}>{headline}.</span>
          </p>
        </header>

        {error && (
          <CalmNote>Some live status isn't available right now. Vance may still be starting, this will fill in once it's reachable.</CalmNote>
        )}

        {/* Setup & health (Doctor) */}
        <DoctorSection
          payload={r}
          grouped={grouped}
          loading={product.loading}
          banner={doctorState.banner}
          ready={doctorState.ready}
          openclaw={openclaw}
          doctor={doctor}
          recheckAll={recheckAll}
        />

        {/* Readiness rings */}
        {r && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel hint="Live capability status">Readiness</SectionLabel>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
              {rings.map((ring) => (
                <ReadinessRing key={ring.label} {...ring} />
              ))}
            </div>
          </section>
        )}

        {/* Trust at a glance bento */}
        <div style={{ display: "grid", gridTemplateColumns: "1.35fr 1fr", gap: 12, marginBottom: 24 }}>
          <PaymentsGlance blocked={paymentBlocked} hasPolicy={!!diagnostics?.payment_policy} />
          <div style={{ display: "grid", gridTemplateRows: "1fr 1fr", gap: 12 }}>
            <Glance
              label="Pending approvals"
              value={apprCount === null ? "—" : apprCount === 0 ? "None" : String(apprCount)}
              note={apprCount ? "Waiting on you." : "Nothing waiting."}
              warm={!!apprCount}
            />
            <Glance
              label="Memory to review"
              value={memPending === null ? "—" : memPending === 0 ? "None" : String(memPending)}
              note="You approve every memory."
              warm={!!memPending}
            />
          </div>
        </div>

        {/* Privacy routing card */}
        <PrivacyRoutingCard routing={privacyRouting} />

        {/* Blocked actions card */}
        <BlockedActionsCard />

        {/* 3 trust promises */}
        <TrustPromises />

        {/* Setup checklist */}
        {setupChecklist.length > 0 && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel hint="Items requiring your attention">Setup checklist</SectionLabel>
            <div className="v-card" style={{ overflow: "hidden" }}>
              {setupChecklist.map((item, idx) => (
                <SetupChecklistRow
                  key={item.key}
                  item={item}
                  last={idx === setupChecklist.length - 1}
                />
              ))}
            </div>
          </section>
        )}

        {/* What to do next */}
        {r && needsAction.length > 0 && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel>What to do next</SectionLabel>
            <div className="v-card" style={{ overflow: "hidden" }}>
              {needsAction.slice(0, 8).map((i, idx) => (
                <ActionRow
                  key={i.key}
                  item={i}
                  last={idx === Math.min(needsAction.length, 8) - 1}
                  onRefresh={async () => { await refresh(); await product.refresh(); }}
                  openclaw={openclaw}
                />
              ))}
            </div>
          </section>
        )}

        {/* Grouped readiness */}
        {!r ? (
          <div className="v-empty">
            <div className="v-empty-title">{product.loading ? "Checking what's ready…" : "Readiness isn't available yet"}</div>
            <div className="v-empty-body">Vance runs on your machine and may still be starting. Give it a few seconds, then Recheck.</div>
          </div>
        ) : (
          (["core", "intelligence", "automation", "optional"] as const).map((sec) =>
            grouped[sec].length === 0 ? null : (
              <section key={sec} style={{ marginBottom: 24 }}>
                <SectionLabel hint={SECTION_META[sec].blurb}>{SECTION_META[sec].label}</SectionLabel>
                <div className="v-card">
                  {grouped[sec].map((i, idx) => (
                    <ReadinessRow
                      key={i.key}
                      item={i}
                      showDetail={showDetail}
                      last={idx === grouped[sec].length - 1}
                    />
                  ))}
                </div>
              </section>
            ),
          )
        )}

        {/* Technical detail (Dev / Your-Own only) */}
        {showDetail && (
          <TechnicalDetail diagnostics={diagnostics} openclaw={openclaw} toolsSurface={toolsSurface} />
        )}
      </div>
    </ScrollArea>
  );
}

/* ── setup & health (Doctor) ────────────────────────────────────────────── */

const CHIP_WORD: Record<ReadinessStatus, string> = {
  ready: "Ready", warn: "Warn", blocked: "Blocked",
};

function StatusChip({ status }: { status: ReadinessStatus }) {
  const color =
    status === "ready" ? "var(--success)"
      : status === "blocked" ? "var(--approval-ink-2)"
        : "var(--ink-2)";
  const dot =
    status === "ready" ? "var(--success)"
      : status === "blocked" ? "var(--approval)"
        : "var(--ink-4)";
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0,
      fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em",
      textTransform: "uppercase", color,
      background: "var(--bg-2)", padding: "3px 8px",
      borderRadius: "var(--r-control)", border: "0.5px solid var(--border)",
      whiteSpace: "nowrap",
    }}>
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: dot, flexShrink: 0 }} />
      {CHIP_WORD[status]}
    </span>
  );
}

/* Env-only flags that have no honest fix-it button: the exact var + restart note. */
const ENV_FIX_BY_KEY: Record<string, { envVar: string }> = {
  local_eco: { envVar: "VANCE_PROVIDER_OLLAMA_ENABLED" },
  web_search: { envVar: "VANCE_WEB_SEARCH_ENABLED" },
  voice_gateway: { envVar: "VANCE_VOICE_ENABLED" },
};

function DoctorSection({
  payload,
  grouped,
  loading,
  banner,
  ready,
  openclaw,
  doctor,
  recheckAll,
}: {
  payload: ReturnType<typeof useReadiness>["readiness"];
  grouped: Record<Section, ReadinessItem[]>;
  loading: boolean;
  banner: string;
  ready: boolean;
  openclaw: ReturnType<typeof useDiagnostics>["openclaw"];
  doctor: ReturnType<typeof useDoctorActions>;
  recheckAll: () => Promise<void>;
}) {
  const order: Section[] = ["core", "intelligence", "automation", "optional"];
  const gatewayEnabled = !!openclaw?.bridge_enabled;

  return (
    <section style={{ marginBottom: 24 }}>
      <SectionLabel hint="Honest health probes, with fixes where they help">Setup & health</SectionLabel>

      {/* Overall banner + top-level actions */}
      <div className={ready ? "v-card" : "v-approval"} style={{
        padding: "16px 16px", marginBottom: 14,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 16, flexWrap: "wrap",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
          <span style={{
            width: 9, height: 9, borderRadius: "50%", flexShrink: 0,
            background: ready ? "var(--success)" : "var(--approval)",
          }} />
          <span style={{
            fontFamily: "var(--font-ui)", fontSize: 14, lineHeight: 1.4,
            color: ready ? "var(--ink)" : "var(--approval-ink-2)",
          }}>
            {banner}
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
          {!ready && (
            <FixitButton onClick={doctor.addModelKey}>Add model key</FixitButton>
          )}
          {gatewayEnabled && (
            <FixitButton
              disabled={doctor.reconnecting}
              onClick={() => { void doctor.restartOpenclaw(recheckAll); }}
            >
              {doctor.reconnecting ? "Restarting..." : "Restart OpenClaw"}
            </FixitButton>
          )}
          <FixitButton onClick={() => { void recheckAll(); }}>Recheck</FixitButton>
          <FixitButton
            disabled={!payload}
            onClick={() => { void doctor.copyDiagnostics(payload); }}
          >
            Copy diagnostics
          </FixitButton>
        </div>
      </div>

      {/* Grouped probes with chips, detail, hint, and targeted fixes */}
      {!payload ? (
        <div className="v-card" style={{ padding: "16px 18px" }}>
          <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)" }}>
            {loading ? "Running readiness checks…" : "Checks aren't available yet. Vance may still be starting, give it a few seconds, then Recheck."}
          </div>
        </div>
      ) : (
        order.map((sec) =>
          grouped[sec].length === 0 ? null : (
            <div key={sec} style={{ marginBottom: 12 }}>
              <div style={{
                fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
                textTransform: "uppercase", color: "var(--ink-3)", margin: "0 2px 7px",
              }}>
                {SECTION_META[sec].label}
              </div>
              <div className="v-card" style={{ overflow: "hidden" }}>
                {grouped[sec].map((i, idx) => (
                  <DoctorRow
                    key={i.key}
                    item={i}
                    last={idx === grouped[sec].length - 1}
                    gatewayEnabled={gatewayEnabled}
                    doctor={doctor}
                    recheckAll={recheckAll}
                  />
                ))}
              </div>
            </div>
          ),
        )
      )}
    </section>
  );
}

function DoctorRow({
  item,
  last,
  gatewayEnabled,
  doctor,
  recheckAll,
}: {
  item: ReadinessItem;
  last: boolean;
  gatewayEnabled: boolean;
  doctor: ReturnType<typeof useDoctorActions>;
  recheckAll: () => Promise<void>;
}) {
  const isGateway = item.key === "openclaw_gateway" || item.key === "openclaw_ws";
  const isProvider = item.key === "provider_policy" || item.key === "model_provider"
    || item.key === "model_key";
  const envFix = ENV_FIX_BY_KEY[item.key];
  const actionable = item.status !== "ready";

  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 12, padding: "12px 16px",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)" }}>
            {item.label}
          </span>
          <StatusChip status={item.status} />
        </div>
        {item.detail && (
          <div style={{
            fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
            marginTop: 4, lineHeight: 1.6, maxWidth: "62ch",
          }}>
            {item.detail}
          </div>
        )}
        {actionable && item.hint && item.hint !== item.detail && (
          <div style={{
            fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)",
            marginTop: 3, lineHeight: 1.6, maxWidth: "62ch",
          }}>
            {item.hint}
          </div>
        )}

        {/* Targeted fixes */}
        {actionable && (
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
            {isProvider && (
              <FixitButton onClick={doctor.addModelKey}>Add model key</FixitButton>
            )}
            {isGateway && gatewayEnabled && (
              <FixitButton
                disabled={doctor.reconnecting}
                onClick={() => { void doctor.restartOpenclaw(recheckAll); }}
              >
                {doctor.reconnecting ? "Restarting..." : "Restart OpenClaw"}
              </FixitButton>
            )}
            {envFix && (
              <span style={{
                fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-2)",
                background: "var(--bg-2)", padding: "4px 8px",
                borderRadius: "var(--r-control)", border: "0.5px solid var(--border)",
              }}>
                Set {envFix.envVar} in .env, then restart the backend.
              </span>
            )}
            <FixitButton onClick={() => { void recheckAll(); }}>Recheck</FixitButton>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── readiness ring ─────────────────────────────────────────────────────── */

const RING_SIZE = 52;
const RING_STROKE = 4;
const RING_R = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRC = 2 * Math.PI * RING_R;

function ReadinessRing({ label, ready, total, blocked }: RingData) {
  const pct = total === 0 ? 0 : ready / total;
  const dash = pct * RING_CIRC;
  const color = blocked ? "var(--approval)" : pct === 1 ? "var(--success)" : pct > 0 ? "var(--ink)" : "var(--ink-4)";
  const textColor = blocked ? "var(--approval-ink-2)" : pct === 1 ? "var(--success)" : "var(--ink)";

  return (
    <div className="v-card" style={{
      display: "flex", flexDirection: "column", alignItems: "center",
      padding: "16px 12px 14px", gap: 10,
    }}>
      <div style={{ position: "relative", width: RING_SIZE, height: RING_SIZE }}>
        <svg width={RING_SIZE} height={RING_SIZE} style={{ transform: "rotate(-90deg)" }}>
          <circle
            cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R}
            fill="none" stroke="var(--border)" strokeWidth={RING_STROKE}
          />
          <circle
            cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R}
            fill="none" stroke={color} strokeWidth={RING_STROKE}
            strokeDasharray={`${dash} ${RING_CIRC - dash}`}
            strokeLinecap="round"
            style={{ transition: `stroke-dasharray var(--dur-3, 0.5s) var(--ease-soft, ease)` }}
          />
        </svg>
        <div style={{
          position: "absolute", inset: 0, display: "flex", alignItems: "center",
          justifyContent: "center",
          fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 500,
          color: textColor,
        }}>
          {total === 0 ? "?" : `${ready}/${total}`}
        </div>
      </div>
      <span style={{
        fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)",
        textAlign: "center", lineHeight: 1.3,
      }}>
        {label}
      </span>
    </div>
  );
}

/* ── privacy routing card ────────────────────────────────────────────────── */

function PrivacyRoutingCard({ routing }: { routing: NonNullable<ReturnType<typeof useDiagnostics>["diagnostics"]>["privacy_routing"] }) {
  if (!routing) return null;

  const localOnly = routing.highly_sensitive_local_only;
  const secretsSafe = routing.secrets_never_to_cloud;
  const localAvail = routing.local_provider_available;

  const badges: Array<{ text: string; ok: boolean }> = [
    { text: "Secrets never to cloud", ok: !!secretsSafe },
    { text: "Local model available", ok: !!localAvail },
    { text: "Sensitive content: local only", ok: !!localOnly },
  ];

  return (
    <section style={{ marginBottom: 24 }}>
      <SectionLabel hint="How Vance routes your data">Privacy routing</SectionLabel>
      <div className="v-card" style={{ padding: "16px 18px" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", marginBottom: 6 }}>
              {routing.enabled ? "Active" : "Not enabled"}
              {routing.active_mode ? (
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginLeft: 10, letterSpacing: "0.08em" }}>
                  {routing.active_mode}
                </span>
              ) : null}
            </div>
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: 0, lineHeight: 1.6, maxWidth: "52ch" }}>
              Vance classifies every request by sensitivity before routing it.
              Highly sensitive content stays on your device; it never leaves for the cloud.
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, flexShrink: 0 }}>
            {badges.map((b) => (
              <span key={b.text} className="v-trust-badge" style={{
                display: "flex", alignItems: "center", gap: 6,
                fontFamily: "var(--font-ui)", fontSize: 12,
                color: b.ok ? "var(--success)" : "var(--ink-3)",
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
                  background: b.ok ? "var(--success)" : "var(--ink-4)",
                }} />
                {b.text}
              </span>
            ))}
          </div>
        </div>
        {routing.recent && (
          <div style={{
            display: "flex", gap: 20, marginTop: 14, paddingTop: 12,
            borderTop: "0.5px solid var(--border)",
            flexWrap: "wrap",
          }}>
            {[
              ["Classified", routing.recent.classified],
              ["Blocked", routing.recent.blocked],
              ["Routed local", routing.recent.routed_local],
              ["Cloud fallback approved", routing.recent.cloud_fallback_approved],
            ].map(([label, val]) => (
              <div key={label as string} style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
                <span style={{ color: "var(--ink-3)", display: "block", marginBottom: 2, letterSpacing: "0.08em", textTransform: "uppercase" }}>{label}</span>
                <span style={{ color: "var(--ink)", fontSize: 13 }}>{String(val ?? 0)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ── blocked actions card ───────────────────────────────────────────────── */

const BLOCKED_ACTIONS = [
  {
    icon: "💳",
    label: "Payments",
    detail: "Vance cannot move money, submit payments, or access financial accounts. This is enforced in the runtime.",
  },
  {
    icon: "🗑",
    label: "Destructive file operations",
    detail: "Vance will not delete, overwrite, or permanently alter files without an explicit step-through approval.",
  },
  {
    icon: "📤",
    label: "Outbound sends",
    detail: "Emails, messages, and form submissions always require your explicit go-ahead before dispatch.",
  },
];

function BlockedActionsCard() {
  return (
    <section style={{ marginBottom: 24 }}>
      <SectionLabel hint="Hard limits, enforced in the runtime">Blocked actions</SectionLabel>
      <div className="v-card" style={{ overflow: "hidden" }}>
        {BLOCKED_ACTIONS.map((a, idx) => (
          <div
            key={a.label}
            style={{
              display: "flex", alignItems: "flex-start", gap: 14, padding: "12px 16px",
              borderBottom: idx === BLOCKED_ACTIONS.length - 1 ? "none" : "0.5px solid var(--border)",
            }}
          >
            <span style={{ fontSize: 16, lineHeight: 1.4, flexShrink: 0, marginTop: 1 }}>{a.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)",
                fontWeight: 500, marginBottom: 3,
              }}>
                {a.label}
              </div>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.6 }}>
                {a.detail}
              </div>
            </div>
            <span style={{
              flexShrink: 0, marginTop: 3,
              fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
              textTransform: "uppercase", color: "var(--ink-3)",
              background: "var(--bg-2)", padding: "2px 8px",
              borderRadius: "var(--r-control)", border: "0.5px solid var(--border)",
            }}>
              Blocked
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── trust promises ─────────────────────────────────────────────────────── */

const TRUST_PROMISES = [
  {
    label: "You are always in the loop",
    detail: "Vance asks before it acts on anything that matters. Approvals are queued, not skipped, and every action is receipted.",
  },
  {
    label: "Your data stays yours",
    detail: "Sensitive content is classified before it moves anywhere. Secrets and personal data never travel to the cloud without your knowledge.",
  },
  {
    label: "Payments and sends require your explicit go-ahead",
    detail: "Money movement and outbound messages are hard-blocked in the runtime. No policy setting or prompt can bypass this gate.",
  },
];

function TrustPromises() {
  return (
    <section style={{ marginBottom: 24 }}>
      <SectionLabel>What we guarantee</SectionLabel>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
        {TRUST_PROMISES.map((p) => (
          <div key={p.label} className="v-card" style={{ padding: "16px 16px 15px" }}>
            <div style={{
              width: 28, height: 28, borderRadius: "50%",
              background: "var(--bg-2)", border: "0.5px solid var(--border)",
              display: "flex", alignItems: "center", justifyContent: "center",
              marginBottom: 12, flexShrink: 0,
            }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--ink)" }} />
            </div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 16, fontWeight: 300, color: "var(--ink)", lineHeight: 1.25, marginBottom: 8 }}>
              {p.label}
            </div>
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", margin: 0, lineHeight: 1.6 }}>
              {p.detail}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── setup checklist row ─────────────────────────────────────────────────── */

function SimpleTrustView({
  modelKeyReady,
  loading,
  readinessAvailable,
}: {
  modelKeyReady: boolean;
  loading: boolean;
  readinessAvailable: boolean;
}): ReactElement {
  // Simple-mode Trust: calm + human. No env-var names, no state internals, no
  // BLOCKED/WARN walls. Says what Vance can do, what it has done, and the single
  // next step (add a model key) when one is missing.
  const goToSettings = () =>
    window.dispatchEvent(new CustomEvent("ghost:navigate", { detail: { view: "settings" } }));

  const CAN_DO: Array<{ title: string; body: string }> = [
    { title: "Open apps and work on your computer", body: "Launch apps and run local actions. This works now, for free, with no setup." },
    { title: "Browse the web and research for you", body: "Read pages, gather sources, and bring back a clean summary." },
    { title: "Run a team of agents on a task", body: "Hand off a job and let Vance dispatch the right agents to finish it." },
  ];

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <TrustStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Trust</span>
            <ModeSwitch />
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "18ch",
          }}>
            What Vance can do, and what it has done.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0", maxWidth: "60ch", lineHeight: 1.6 }}>
            Vance handles the work. You approve anything risky. Here is what it can do for you today.
          </p>
        </header>

        {/* Next step (single, clear). Ochre is reserved for this trust moment. */}
        {!modelKeyReady ? (
          <section
            className="v-approval"
            style={{ padding: "20px 24px", marginBottom: 24, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 18, flexWrap: "wrap" }}
          >
            <div style={{ flex: 1, minWidth: 260 }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 300, color: "var(--approval-ink-2)", lineHeight: 1.25, marginBottom: 6 }}>
                Add a model key to run real tasks
              </div>
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--approval-ink)", margin: 0, lineHeight: 1.6, maxWidth: "58ch" }}>
                Opening apps and local actions already work for free. To research the web and run full
                tasks, add your own model key. It stays on your machine.
              </p>
            </div>
            <button className="v-btn v-btn--approval v-focus" onClick={goToSettings} style={{ fontSize: 13, flexShrink: 0 }}>
              Add a model key
            </button>
          </section>
        ) : (
          <section className="v-card" style={{ padding: "16px 20px", marginBottom: 24, display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--success)", flexShrink: 0 }} />
            <div>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", fontWeight: 500 }}>
                You are set up to run real tasks
              </div>
              <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-3)", marginTop: 2 }}>
                A model key is in place. Ask Vance to do something from Home.
              </div>
            </div>
          </section>
        )}

        {/* What Vance can do */}
        <section style={{ marginBottom: 24 }}>
          <SectionLabel>What Vance can do</SectionLabel>
          <div className="v-card" style={{ overflow: "hidden" }}>
            {CAN_DO.map((c, idx) => (
              <div
                key={c.title}
                style={{
                  display: "flex", alignItems: "flex-start", gap: 12, padding: "14px 16px",
                  borderBottom: idx === CAN_DO.length - 1 ? "none" : "0.5px solid var(--border)",
                }}
              >
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--ink)", flexShrink: 0, marginTop: 6 }} />
                <div>
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", fontWeight: 500 }}>{c.title}</div>
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", marginTop: 2, lineHeight: 1.6 }}>{c.body}</div>
                </div>
              </div>
            ))}
          </div>
          {!readinessAvailable && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "10px 2px 0" }}>
              {loading ? "Checking live status..." : "Live status will fill in once Vance is reachable."}
            </p>
          )}
        </section>

        {/* The guarantees, reused (calm + human already). */}
        <TrustPromises />
      </div>
    </ScrollArea>
  );
}

function SetupChecklistRow({
  item,
  last,
}: {
  item: { key: string; severity: string; message: string };
  last: boolean;
}) {
  const isError = item.severity === "error";
  const dotColor = isError ? "var(--approval)" : "var(--ink-4)";
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 12, padding: "11px 16px",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      <span style={{
        width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
        background: dotColor,
      }} />
      <span style={{ flex: 1, fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>
        {item.message}
      </span>
      <span style={{
        fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: isError ? "var(--approval-ink-2)" : "var(--ink-3)",
        whiteSpace: "nowrap",
      }}>
        {item.severity}
      </span>
    </div>
  );
}

/* ── action row with fix-it buttons ─────────────────────────────────────── */

function ActionRow({
  item,
  last,
  onRefresh,
  openclaw,
}: {
  item: ReadinessItem;
  last: boolean;
  onRefresh: () => Promise<void>;
  openclaw: ReturnType<typeof useDiagnostics>["openclaw"];
}) {
  const [busy, setBusy] = useState(false);

  const isGatewayItem = item.key === "openclaw_gateway" || item.key === "openclaw_ws";
  const isProviderItem = item.key === "provider_policy";

  const handleReconnect = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/openclaw/reconnect`, {
        method: "POST",
        headers: hdrs,
      });
      if (res.ok) {
        toast("Reconnecting. Refreshing status…");
        await onRefresh();
      } else if (res.status === 401) {
        toast("Your session expired. Sign in again, then retry.", { type: "error" });
      } else {
        toast("Couldn't reconnect just now. Give it a moment and try again.", { type: "error" });
      }
    } catch {
      toast("Vance can't reach its local engine. It may still be starting, give it a few seconds and retry.", { type: "error" });
    } finally {
      setBusy(false);
    }
  }, [busy, onRefresh]);

  const handleGatewayRestart = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${BACKEND_BASE_URL}/api/v3/openclaw/gateway-restart`, {
        method: "POST",
        headers: hdrs,
      });
      if (res.ok) {
        toast("Restarting the gateway. Refreshing status…");
        await onRefresh();
      } else if (res.status === 401) {
        toast("Your session expired. Sign in again, then retry.", { type: "error" });
      } else {
        toast("Couldn't restart the gateway just now. Give it a moment and try again.", { type: "error" });
      }
    } catch {
      toast("Vance can't reach its local engine. It may still be starting, give it a few seconds and retry.", { type: "error" });
    } finally {
      setBusy(false);
    }
  }, [busy, onRefresh]);

  const handleRefreshProvider = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      toast("Refreshing provider status…");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }, [busy, onRefresh]);

  return (
    <div
      className="v-trust-action-row"
      style={{
        display: "flex", alignItems: "flex-start", gap: 12, padding: "12px 16px",
        borderBottom: last ? "none" : "0.5px solid var(--border)",
      }}
    >
      <span style={{ marginTop: 4 }}><StatusDot status={item.status} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)" }}>
          {item.label}
        </div>
        <div style={{
          fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)",
          marginTop: 3, lineHeight: 1.6, maxWidth: "62ch",
        }}>
          {item.hint || item.detail}
        </div>
        {/* Fix-it buttons */}
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          {isGatewayItem && openclaw?.bridge_enabled && (
            <>
              <FixitButton disabled={busy} onClick={handleReconnect}>
                {busy ? "Reconnecting..." : "Reconnect WS"}
              </FixitButton>
              <FixitButton disabled={busy} onClick={handleGatewayRestart}>
                {busy ? "Restarting..." : "Restart gateway"}
              </FixitButton>
            </>
          )}
          {isProviderItem && (
            <FixitButton disabled={busy} onClick={handleRefreshProvider}>
              {busy ? "Rechecking..." : "Recheck status"}
            </FixitButton>
          )}
        </div>
      </div>
      <span className="v-eyebrow" style={{
        fontSize: 10,
        color: item.status === "blocked" ? "var(--approval-ink-2)" : "var(--ink-3)",
        whiteSpace: "nowrap", marginTop: 4,
      }}>
        {STATUS_WORD[item.status]}
      </span>
    </div>
  );
}

function FixitButton({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      className="v-btn v-btn--ghost v-focus"
      disabled={disabled}
      onClick={onClick}
      style={{
        fontSize: 12, padding: "4px 10px",
        borderRadius: "var(--r-control)",
        fontFamily: "var(--font-ui)",
        transition: `opacity var(--dur-1) var(--ease)`,
      }}
    >
      {children}
    </button>
  );
}

/* ── rows + status ─────────────────────────────────────────────────────── */

function ReadinessRow({ item, showDetail, last }: { item: ReadinessItem; showDetail: boolean; last: boolean }) {
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 12, padding: "10px 14px",
      borderBottom: last ? "none" : "0.5px solid var(--border)",
    }}>
      <StatusDot status={item.status} />
      <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", flex: 1, minWidth: 0 }}>
        {item.label}
      </span>
      {showDetail && item.detail && (
        <span
          style={{
            fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)",
            maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}
          title={item.detail}
        >
          {item.detail}
        </span>
      )}
      <span style={{
        fontFamily: "var(--font-ui)", fontSize: 12,
        color: item.status === "ready" ? "var(--ink-3)" : "var(--ink-2)",
        whiteSpace: "nowrap",
      }}>
        {STATUS_WORD[item.status]}
      </span>
    </div>
  );
}

function StatusDot({ status }: { status: ReadinessStatus }) {
  const base = { width: 8, height: 8, borderRadius: "50%", flexShrink: 0, display: "inline-block" } as const;
  if (status === "ready") return <span aria-hidden style={{ ...base, background: "var(--ink)" }} />;
  if (status === "warn") return <span aria-hidden style={{ ...base, background: "transparent", border: "1px solid var(--ink-4)" }} />;
  return <span aria-hidden style={{ ...base, background: "transparent", border: "2px solid var(--ink)" }} />;
}

function Glance({ label, value, note, warm }: { label: string; value: string; note: string; warm?: boolean }) {
  return (
    <div className={warm ? "v-approval" : "v-card"} style={{ padding: "12px 16px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        {warm && <span className="v-approval-dot" />}
        <span style={{
          fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
          textTransform: "uppercase", color: warm ? "var(--approval-ink)" : "var(--ink-3)",
        }}>
          {label}
        </span>
      </div>
      <div style={{
        fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 23,
        color: warm ? "var(--approval-ink-2)" : "var(--ink)",
        letterSpacing: "-0.01em", lineHeight: 1.1,
      }}>
        {value}
      </div>
      <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: warm ? "var(--approval-ink)" : "var(--ink-3)", marginTop: 4 }}>
        {note}
      </div>
    </div>
  );
}

function PaymentsGlance({ blocked, hasPolicy }: { blocked: boolean; hasPolicy: boolean }) {
  const value = blocked ? "Hard-blocked" : hasPolicy ? "Policy pending" : "—";
  return (
    <div className="v-tile" style={{ display: "flex" }}>
      <div className="v-tile-core" style={{
        padding: "20px 24px", display: "flex", flexDirection: "column",
        justifyContent: "space-between", width: "100%", minHeight: 132,
      }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{
            fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.14em",
            textTransform: "uppercase", color: "var(--ink-3)",
          }}>
            Payments
          </span>
          {blocked && <span className="v-approval-badge"><span className="v-approval-dot" />Guarded</span>}
        </div>
        <div>
          <div style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 34,
            color: "var(--ink)", letterSpacing: "-0.02em", lineHeight: 1,
          }}>
            {value}
          </div>
          <p style={{
            fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)",
            margin: "8px 0 0", lineHeight: 1.6, maxWidth: "40ch",
          }}>
            Vance has no payment path. It can never move money, and that is enforced in the runtime, not just the UI.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── scoped component styles ─────────────────────────────────────────────── */

function TrustStyles() {
  return (
    <style>{`
      .v-trust-action-row { transition: background var(--dur-1) var(--ease); }
      .v-trust-action-row:hover { background: var(--bg-2); }
      .v-trust-badge { transition: color var(--dur-1) var(--ease); }
    `}</style>
  );
}

/* ── layout helpers ─────────────────────────────────────────────────────── */

function SectionLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "0 2px 11px" }}>
      <span className="v-section-label">{children}</span>
      {hint && (
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-4)" }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function CalmNote({ children }: { children: ReactNode }) {
  return (
    <div style={{
      marginBottom: 24, padding: "12px 16px",
      border: "0.5px solid var(--border-2)",
      borderRadius: 8, background: "var(--bg-2)",
      fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)",
    }}>
      {children}
    </div>
  );
}

function RefreshGlyph({ spinning }: { spinning?: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
         style={spinning ? { animation: "vanceRotateSlow 1s linear infinite" } : undefined}>
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

/* ── technical detail (Dev / Your-Own) ─────────────────────────────────── */

function TechnicalDetail({
  diagnostics,
  openclaw,
  toolsSurface,
}: {
  diagnostics: ReturnType<typeof useDiagnostics>["diagnostics"];
  openclaw: ReturnType<typeof useDiagnostics>["openclaw"];
  toolsSurface: ReturnType<typeof useDiagnostics>["toolsSurface"];
}) {
  const [open, setOpen] = useState(false);
  const runtime = (diagnostics as unknown as { runtime?: Record<string, unknown> })?.runtime ?? {};
  const vm = diagnostics?.vance_mode ?? (runtime.vance_mode as NonNullable<typeof diagnostics>['vance_mode'] | undefined);
  const mp = diagnostics?.model_provider ?? (runtime.model_provider as NonNullable<typeof diagnostics>['model_provider'] | undefined);
  const lr = diagnostics?.local_routing ?? (runtime.local_routing as NonNullable<typeof diagnostics>['local_routing'] | undefined);
  const orch = diagnostics?.orchestrator ?? (runtime.orchestrator as NonNullable<typeof diagnostics>['orchestrator'] | undefined);
  const pay = diagnostics?.payment_policy ?? (runtime.payment_policy as NonNullable<typeof diagnostics>['payment_policy'] | undefined);
  const pr = diagnostics?.privacy_routing ?? (runtime.privacy_routing as NonNullable<typeof diagnostics>['privacy_routing'] | undefined);
  const vg = diagnostics?.voice_gateway ?? (runtime.voice_gateway as NonNullable<typeof diagnostics>['voice_gateway'] | undefined);

  return (
    <section style={{ marginTop: 30 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="v-card v-card-pressable v-focus"
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "12px 16px", color: "var(--ink-2)", fontFamily: "var(--font-mono)",
          fontSize: 11, letterSpacing: "0.12em", textTransform: "uppercase",
        }}
        aria-expanded={open}
      >
        <span>Technical detail · Dev</span>
        <span style={{ fontSize: 12 }}>{open ? "–" : "+"}</span>
      </button>
      {open && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
          <DevCard title="Provider · runtime">
            {openclaw ? (
              <Kv rows={[
                ["bridge_enabled", String(openclaw.bridge_enabled ?? "—")],
                ["provider", openclaw.provider ?? "—"],
                ["model", openclaw.model ?? "—"],
                ["base_url", openclaw.base_url ?? "—"],
                ["ok", openclaw.ok === undefined ? "—" : String(openclaw.ok)],
              ]} />
            ) : <DevPending>`/api/v3/openclaw/status` not reachable.</DevPending>}
          </DevCard>

          <DevCard title="Vance mode · routing">
            {vm ? (
              <Kv rows={[
                ["active", vm.active ?? "—"],
                ["valid", vm.valid === undefined ? "—" : String(vm.valid)],
                ["policy", vm.policy_summary ?? mp?.policy?.summary ?? "—"],
                ["eco_first", mp?.policy?.eco_first === undefined ? "—" : String(mp.policy.eco_first)],
                ["available", (vm.available_modes ?? []).join(", ") || "—"],
              ]} />
            ) : <DevPending>Not reporting `vance_mode` yet.</DevPending>}
          </DevCard>

          <DevCard title="Capabilities">
            {(lr || orch) ? (
              <Kv rows={[
                ["local_model", lr?.ollama?.t1_model ?? "—"],
                ["eligible_text", (lr?.eligible_intents ?? []).join(", ") || "—"],
                ["local_runs_ok", String(lr?.recent_local_ok ?? 0)],
                ["orchestrator", orch ? `${orch.enabled ? "enabled" : "off"} · ${orch.version ?? "—"} · ${orch.parallel ? "parallel" : "serial"}` : "—"],
                ["last_run", orch?.last_run_status ?? "—"],
              ]} />
            ) : <DevPending>Not reporting capabilities yet.</DevPending>}
          </DevCard>

          <DevCard title="Payment policy">
            {pay ? (
              <Kv rows={[
                ["execution_enabled", String(pay.execution_enabled)],
                ["reason", pay.reason ?? "—"],
                ["future_modes", (pay.future_modes ?? []).join(", ") || "—"],
              ]} />
            ) : <DevPending>Not reporting `payment_policy` yet.</DevPending>}
          </DevCard>

          <DevCard title="Privacy routing">
            {pr ? (
              <Kv rows={[
                ["enabled", String(pr.enabled ?? "—")],
                ["active_mode", pr.active_mode ?? "—"],
                ["default_level", pr.default_level ?? "—"],
                ["local_available", String(pr.local_provider_available ?? "—")],
                ["highly_sensitive", pr.highly_sensitive_local_only ? "local only" : "cloud allowed"],
                ["cloud_fallback", pr.cloud_fallback_policy ?? "—"],
                ["secrets_safe", String(pr.secrets_never_to_cloud ?? "—")],
              ]} />
            ) : <DevPending>Not reporting `privacy_routing` yet.</DevPending>}
          </DevCard>

          <DevCard title="Voice gateway">
            {vg ? (
              <Kv rows={[
                ["enabled", String(vg.enabled ?? "—")],
                ["auth_configured", String(vg.auth_configured ?? "—")],
                ["elevenlabs_ready", String(vg.elevenlabs_ready ?? "—")],
                ["active_sessions", String(vg.active_sessions ?? 0)],
                ["tools_via_voice", String(vg.tools_executed_via_voice ?? false)],
                ["secrets_exposed", String(vg.secrets_exposed ?? false)],
              ]} />
            ) : <DevPending>Not reporting `voice_gateway` yet.</DevPending>}
          </DevCard>

          <DevCard title={`Tools surface · ${toolsSurface?.count ?? toolsSurface?.tools?.length ?? 0}`}>
            {toolsSurface ? (
              <ul style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 200, overflowY: "auto" }}>
                {(toolsSurface.tools ?? []).map((t, i) => (
                  <li key={`${t.name}-${i}`} style={{
                    display: "grid", gridTemplateColumns: "1fr auto", gap: 12,
                    padding: "5px 0", borderBottom: "0.5px solid var(--border)",
                    fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink)",
                  }}>
                    <span>{t.name}</span>
                    <span style={{ color: "var(--ink-3)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                      {t.risk ?? ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <DevPending>`/api/v3/openclaw/tools-surface` not reachable.</DevPending>}
          </DevCard>
        </div>
      )}
    </section>
  );
}

function DevCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="v-card" style={{ padding: "16px 16px 14px" }}>
      <div style={{
        fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em",
        textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 12,
      }}>
        {title}
      </div>
      {children}
    </div>
  );
}

function Kv({ rows }: { rows: [string, string][] }) {
  return (
    <dl style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 11 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{
          display: "grid", gridTemplateColumns: "130px 1fr", gap: 10,
          padding: "4px 0", borderBottom: "0.5px solid var(--border)",
        }}>
          <dt style={{ color: "var(--ink-3)" }}>{k}</dt>
          <dd style={{ margin: 0, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis" }} title={v}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function DevPending({ children }: { children: ReactNode }) {
  return <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5 }}>{children}</div>;
}
