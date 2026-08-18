/**
 * ContextScanView, "Context" as a first-class surface (T2).
 *
 * A scan lets Vance read and index parts of your machine so it can work with
 * your real context. It is gated by design and the page makes the gates visible:
 *
 *   - Scope: "manual" and "folders" only touch what you list. "full" reads much
 *     more, so it requires an explicit consent step before it can run.
 *   - Deny-list: paths the scan never touches, read from the backend and shown
 *     here so the boundary is not a secret.
 *   - Status: a plain count of what was scanned, indexed, and skipped.
 *
 * Props mirror SettingsView / ConnectorsView: { session, getAuthHeaders }.
 * getAuthHeaders is accepted for parity; the hook reads the live Supabase
 * session itself, matching the other v3 hooks.
 *
 * Owned file. Does not edit App.tsx, Sidebar.tsx, src/index.css, or other views.
 *
 * House style: no em dashes.
 */

import { useCallback, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  IconScan,
  IconFolder,
  IconPlus,
  IconX,
  IconRefresh,
  IconShieldLock,
  IconListCheck,
} from "@tabler/icons-react";
import { ScrollArea } from "../ui/ScrollArea";
import { toast } from "../../lib/uiEvents";
import { useContextScan, type ScanScope } from "../../hooks/useContextScan";

interface Props {
  session: Session | null;
  // Accepted for signature parity with the other v3 views. The scan hook reads
  // the live Supabase session directly, like useModelKey and useTriggers.
  getAuthHeaders?: () => Record<string, string>;
}

const SCOPES: { id: ScanScope; label: string; blurb: string }[] = [
  { id: "manual", label: "Manual", blurb: "Only the exact folders you list. Nothing else is touched." },
  { id: "folders", label: "Folders", blurb: "Your listed folders and what is inside them." },
  { id: "full", label: "Full", blurb: "A broad read of your machine. Needs your explicit consent first." },
];

export function ContextScanView({ session }: Props): ReactElement {
  const ctx = useContextScan();
  const [scope, setScope] = useState<ScanScope>("manual");
  const [folders, setFolders] = useState<string[]>([]);
  const [folderInput, setFolderInput] = useState("");
  const [consented, setConsented] = useState(false);

  const needsFolders = scope === "manual" || scope === "folders";
  const fullNeedsConsent = scope === "full" && !consented;
  const missingFolders = needsFolders && folders.length === 0;

  const addFolder = useCallback(() => {
    const trimmed = folderInput.trim();
    if (!trimmed) return;
    setFolders((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setFolderInput("");
  }, [folderInput]);

  const removeFolder = useCallback((p: string) => {
    setFolders((prev) => prev.filter((x) => x !== p));
  }, []);

  const runScan = useCallback(async () => {
    if (fullNeedsConsent) {
      toast("Give consent for a full scan first.", { type: "default" });
      return;
    }
    if (missingFolders) {
      toast("Add at least one folder for this scope.", { type: "default" });
      return;
    }
    const result = await ctx.scan({
      scope,
      folders: needsFolders ? folders : undefined,
      confirm: scope === "full" ? consented : undefined,
    });
    if (result.ok) {
      const n = result.indexed ?? result.scanned ?? 0;
      toast(`Scan done. ${n} indexed.`, { type: "success" });
    } else if (result.status === "needs_consent") {
      toast("That scan needs consent. Tick the consent box, then scan.", { type: "default" });
    } else if (result.status === "needs_model") {
      toast("That scan needs a model. Add a model key in Settings.", { type: "default" });
    } else if (result.detail) {
      toast(result.detail, { type: "error" });
    }
  }, [ctx, scope, folders, needsFolders, consented, fullNeedsConsent, missingFolders]);

  const scanDisabled = !ctx.available || ctx.scanning || fullNeedsConsent || missingFolders;

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <ContextStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Context</span>
            <button
              onClick={() => void ctx.refresh()}
              className="v-icon-btn v-tip v-focus"
              aria-label="Refresh status"
              data-tip="Refresh status"
            >
              <span className="v-icon-glyph">
                <IconRefresh size={15} stroke={1.5} style={ctx.loading ? { animation: "vanceRotateSlow 1s linear infinite" } : undefined} />
              </span>
            </button>
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "20ch",
          }}>
            Give Vance your context.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0", maxWidth: "64ch", lineHeight: 1.6 }}>
            Vance can read and index parts of your machine so it works with your real files.
            You choose the scope. A full read asks for your consent first, and a deny-list of
            paths is never touched.
          </p>
        </header>

        {!ctx.available && (
          <div className="v-card" style={{ padding: "16px 18px", marginBottom: 20, border: "0.5px solid color-mix(in srgb, var(--warning) 40%, transparent)", background: "color-mix(in srgb, var(--warning) 6%, var(--surface))" }}>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", marginBottom: 3 }}>
              Scanning is not available on this build.
            </div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.6 }}>
              The context service is not wired here yet. When it is, you will be able to scope a scan and index your files.
            </div>
          </div>
        )}

        {/* Scope selector */}
        <section style={{ marginBottom: 24 }}>
          <SectionLabel hint="What Vance is allowed to read">Scope</SectionLabel>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }} className="v-scope-grid">
            {SCOPES.map((s) => {
              const active = scope === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => { setScope(s.id); if (s.id !== "full") setConsented(false); }}
                  className="v-focus"
                  aria-pressed={active}
                  style={{
                    textAlign: "left", cursor: "pointer",
                    padding: "14px 15px", borderRadius: "var(--r-card)",
                    background: active ? "var(--bg-3)" : "var(--surface)",
                    border: active ? "1px solid var(--ink-4)" : "0.5px solid var(--border)",
                    transition: "border-color var(--dur-1, 150ms) var(--ease, ease), background var(--dur-1, 150ms) var(--ease, ease)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, fontWeight: 500, color: "var(--ink)" }}>
                      {s.label}
                    </span>
                    {s.id === "full" && (
                      <span style={{
                        fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.1em", textTransform: "uppercase",
                        color: "var(--approval-ink-2)", border: "0.5px solid var(--approval-border)",
                        borderRadius: "var(--r-control)", padding: "1px 6px",
                      }}>
                        Consent
                      </span>
                    )}
                  </div>
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5 }}>
                    {s.blurb}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Folder add / remove (manual + folders scopes) */}
        {needsFolders && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel hint={folders.length ? `${folders.length} added` : "Add at least one"}>Folders</SectionLabel>
            <div className="v-card" style={{ padding: "14px 16px" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addFolder(); }}
                  placeholder="C:\\Users\\you\\Documents"
                  spellCheck={false}
                  disabled={!ctx.available}
                  className="v-focus"
                  style={{
                    flex: 1, minWidth: 220,
                    fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--ink)",
                    background: "var(--surface)", border: "0.5px solid var(--border-2)",
                    borderRadius: "var(--r-control)", padding: "8px 12px", outline: "none",
                  }}
                />
                <button
                  className="v-btn v-btn--ghost v-focus"
                  onClick={addFolder}
                  disabled={!ctx.available || !folderInput.trim()}
                  style={{ fontSize: 13 }}
                >
                  <span className="v-btn-icon"><IconPlus size={15} stroke={1.7} /></span>
                  Add
                </button>
              </div>

              {folders.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
                  {folders.map((p) => (
                    <div key={p} style={{
                      display: "flex", alignItems: "center", gap: 10,
                      padding: "8px 10px", borderRadius: "var(--r-control)",
                      background: "var(--bg-2)", border: "0.5px solid var(--border)",
                    }}>
                      <IconFolder size={14} stroke={1.5} style={{ color: "var(--ink-3)", flexShrink: 0 }} />
                      <span style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)", wordBreak: "break-all" }}>
                        {p}
                      </span>
                      <button
                        onClick={() => removeFolder(p)}
                        className="v-icon-btn v-tip v-focus"
                        aria-label={`Remove ${p}`}
                        data-tip="Remove"
                        style={{ flexShrink: 0 }}
                      >
                        <span className="v-icon-glyph"><IconX size={13} stroke={1.75} /></span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Consent step (full scope only) */}
        {scope === "full" && (
          <section style={{ marginBottom: 24 }}>
            <SectionLabel>Consent</SectionLabel>
            <div className="v-approval" style={{ padding: "16px 18px" }}>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                <div aria-hidden style={{
                  width: 32, height: 32, borderRadius: 8, flexShrink: 0,
                  background: "var(--bg-3)", border: "0.5px solid var(--approval-border)",
                  display: "flex", alignItems: "center", justifyContent: "center", color: "var(--approval-ink-2)",
                }}>
                  <IconShieldLock size={17} stroke={1.6} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--approval-ink)", fontWeight: 500, marginBottom: 4 }}>
                    A full scan reads broadly across your machine.
                  </div>
                  <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-2)", margin: "0 0 12px", lineHeight: 1.6, maxWidth: "62ch" }}>
                    It still skips everything on the deny-list below. Nothing scans until you give the go-ahead.
                  </p>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={consented}
                      onChange={(e) => setConsented(e.target.checked)}
                      style={{ width: 15, height: 15, accentColor: "var(--approval-ink-2)", cursor: "pointer" }}
                    />
                    <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)" }}>
                      I consent to a full scan of my machine.
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Scan action */}
        <section style={{ marginBottom: 24 }}>
          <button
            className="v-btn v-btn--primary v-btn--lg v-focus"
            onClick={() => void runScan()}
            disabled={scanDisabled}
          >
            <span className="v-btn-icon"><IconScan size={16} stroke={1.6} /></span>
            {ctx.scanning ? "Scanning…" : "Scan now"}
          </button>
          {fullNeedsConsent && (
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--approval-ink-2)", marginLeft: 12 }}>
              Consent required for a full scan.
            </span>
          )}
          {missingFolders && (
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", marginLeft: 12 }}>
              Add a folder to scan.
            </span>
          )}
          {ctx.error && (
            <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--error)", margin: "10px 2px 0", lineHeight: 1.5 }}>
              {ctx.error}
            </p>
          )}
        </section>

        {/* Status summary */}
        <section style={{ marginBottom: 24 }}>
          <SectionLabel hint={ctx.status?.last_run ?? undefined}>Status</SectionLabel>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }} className="v-stat-grid">
            <StatCard label="Scanned" value={ctx.status?.scanned ?? 0} />
            <StatCard label="Indexed" value={ctx.status?.indexed ?? 0} />
            <StatCard label="Skipped" value={ctx.status?.skipped ?? 0} />
          </div>
        </section>

        {/* Deny-list */}
        <section>
          <SectionLabel hint="Never scanned, whatever the scope">Deny-list</SectionLabel>
          <div className="v-card" style={{ padding: "14px 16px" }}>
            {ctx.denyList.length === 0 ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--ink-3)" }}>
                <IconListCheck size={15} stroke={1.5} />
                <span style={{ fontFamily: "var(--font-ui)", fontSize: 13, lineHeight: 1.5 }}>
                  No deny-list reported by this build. Scoped scans still only touch what you list.
                </span>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {ctx.denyList.map((p) => (
                  <div key={p} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 2px" }}>
                    <IconShieldLock size={13} stroke={1.5} style={{ color: "var(--ink-4)", flexShrink: 0 }} />
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-2)", wordBreak: "break-all" }}>
                      {p}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {!session && (
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "16px 2px 0", lineHeight: 1.5 }}>
            You are not signed in. On a local machine Vance still resolves you as the single user.
          </p>
        )}
      </div>
    </ScrollArea>
  );
}

/* ── shared bits ───────────────────────────────────────────────────────────── */

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="v-card" style={{ padding: "16px 18px" }}>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 30, color: "var(--ink)", lineHeight: 1, letterSpacing: "-0.01em" }}>
        {value}
      </div>
      <div className="v-eyebrow" style={{ marginTop: 8, fontSize: 10, color: "var(--ink-4)" }}>{label}</div>
    </div>
  );
}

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

function ContextStyles() {
  return (
    <style>{`
      @media (max-width: 720px) {
        .v-scope-grid, .v-stat-grid { grid-template-columns: 1fr !important; }
      }
    `}</style>
  );
}
