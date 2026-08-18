/**
 * ImportView, "Import" as a first-class surface (T2).
 *
 * Importing points Vance at a folder of skills or assets on your machine. The
 * backend classifies what it finds, scans it for risk, and registers it. The
 * import is never trusted on sight: every item carries a risk verdict
 * (CLEAN, WARN, REVIEW, BLOCK) and the plain reasons behind it. A BLOCK item is
 * kept for the record but can never be enabled, and the page says so honestly.
 *
 * Three ways in, all sending a path to POST /api/v3/import:
 *   - Drag a folder onto the drop zone (Electron exposes file.path on drop).
 *   - Choose a folder with the native picker, when this build exposes one.
 *   - Paste a path and let Vance AI scan it.
 *
 * Props mirror SettingsView / ConnectorsView: { session, getAuthHeaders }.
 * getAuthHeaders is accepted for signature parity; the hook reads the live
 * Supabase session itself, matching the other v3 hooks.
 *
 * Owned file. Does not edit App.tsx, Sidebar.tsx, src/index.css, or other views.
 *
 * House style: no em dashes.
 */

import { useCallback, useRef, useState } from "react";
import type { DragEvent, ReactElement, ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  IconFolderPlus,
  IconSparkles,
  IconUpload,
  IconTrash,
  IconRefresh,
  IconShieldCheck,
  IconAlertTriangle,
  IconEye,
  IconBan,
} from "@tabler/icons-react";
import { ScrollArea } from "../ui/ScrollArea";
import { toast } from "../../lib/uiEvents";
import { useImport, type ImportItem, type ImportVerdict } from "../../hooks/useImport";

interface Props {
  session: Session | null;
  // Accepted for signature parity with the other v3 views. The import hook reads
  // the live Supabase session directly, like useModelKey and useTriggers.
  getAuthHeaders?: () => Record<string, string>;
}

/* ── Electron folder access ────────────────────────────────────────────────── */

// The renderer's preload may expose a native folder picker on a future build.
// We probe for it defensively and fall back to manual path entry, so we never
// imply a capability the build does not have.
type FolderPicker = () => Promise<string | null>;
function getFolderPicker(): FolderPicker | null {
  if (typeof window === "undefined") return null;
  const api = (window as unknown as {
    electronAPI?: { dialog?: { openFolder?: FolderPicker }; fs?: { chooseFolder?: FolderPicker } };
  }).electronAPI;
  const fn = api?.dialog?.openFolder ?? api?.fs?.chooseFolder;
  return typeof fn === "function" ? fn : null;
}

// In Electron, dropped File objects carry an absolute `.path`. We read it from
// the drop without needing a preload bridge.
function pathFromDrop(e: DragEvent): string | null {
  const file = e.dataTransfer?.files?.[0] as (File & { path?: string }) | undefined;
  if (file?.path) return file.path;
  // DataTransferItem.webkitGetAsEntry gives a name only (no abs path) in browser
  // contexts; we cannot trust it for a real import, so we return null and let the
  // user paste the path instead.
  return null;
}

/* ── verdict taxonomy ──────────────────────────────────────────────────────── */

function verdictMeta(v: ImportVerdict): { label: string; tone: string; bg: string; border: string; Icon: typeof IconShieldCheck } {
  switch (v) {
    case "CLEAN":
      return { label: "Clean", tone: "var(--success)", bg: "var(--success-bg)", border: "var(--success)", Icon: IconShieldCheck };
    case "WARN":
      return { label: "Warn", tone: "var(--warning)", bg: "color-mix(in srgb, var(--warning) 10%, transparent)", border: "var(--warning)", Icon: IconAlertTriangle };
    case "REVIEW":
      // Ochre = needs your judgment. Trust color, reserved for review.
      return { label: "Review", tone: "var(--approval-ink-2)", bg: "var(--approval-bg)", border: "var(--approval-border)", Icon: IconEye };
    case "BLOCK":
      return { label: "Blocked", tone: "var(--error)", bg: "color-mix(in srgb, var(--error) 8%, transparent)", border: "color-mix(in srgb, var(--error) 40%, transparent)", Icon: IconBan };
  }
}

/* ── main view ─────────────────────────────────────────────────────────────── */

export function ImportView({ session }: Props): ReactElement {
  const imp = useImport();
  const [path, setPath] = useState("");
  const [dragging, setDragging] = useState(false);
  const [lastResult, setLastResult] = useState<ImportItem | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const folderPicker = getFolderPicker();

  const runImport = useCallback(async (p: string) => {
    const result = await imp.importPath(p);
    if (result.ok) {
      setPath("");
      setLastResult(result.item ?? null);
      const verdict = result.item?.verdict;
      if (verdict === "BLOCK") {
        toast("Imported and blocked: this item cannot be enabled.", { type: "error" });
      } else if (verdict === "REVIEW" || verdict === "WARN") {
        toast(`Imported. Verdict: ${verdict}. Review before enabling.`, { type: "default" });
      } else {
        toast("Imported and scanned clean.", { type: "success" });
      }
    } else {
      setLastResult(null);
      if (result.detail) toast(result.detail, { type: "error" });
    }
  }, [imp]);

  const onDrop = useCallback((e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = pathFromDrop(e);
    if (dropped) {
      void runImport(dropped);
    } else {
      toast("Could not read that folder's path. Paste it below instead.", { type: "error" });
    }
  }, [runImport]);

  const onChooseFolder = useCallback(async () => {
    if (!folderPicker) {
      // No native picker on this build. Focus the manual field honestly.
      inputRef.current?.focus();
      toast("Paste the folder path below, then Scan.", { type: "default" });
      return;
    }
    const chosen = await folderPicker();
    if (chosen) void runImport(chosen);
  }, [folderPicker, runImport]);

  const onAiScan = useCallback(() => {
    const trimmed = path.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      toast("Paste a folder path to scan.", { type: "default" });
      return;
    }
    void runImport(trimmed);
  }, [path, runImport]);

  return (
    <ScrollArea contentStyle={{ padding: "32px 40px 64px" }}>
      <ImportStyles />
      <div style={{ maxWidth: "var(--content-default)", margin: "0 auto" }}>

        {/* Header */}
        <header style={{ marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 14 }}>
            <span className="v-eyebrow">Import</span>
            <button
              onClick={() => void imp.refresh()}
              className="v-icon-btn v-tip v-focus"
              aria-label="Refresh registry"
              data-tip="Refresh registry"
            >
              <span className="v-icon-glyph">
                <IconRefresh size={15} stroke={1.5} style={imp.loading ? { animation: "vanceRotateSlow 1s linear infinite" } : undefined} />
              </span>
            </button>
          </div>
          <h1 style={{
            fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 38,
            color: "var(--ink)", margin: 0, letterSpacing: "-0.015em",
            lineHeight: 1.1, maxWidth: "20ch",
          }}>
            Bring your own skills.
          </h1>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink-2)", margin: "12px 0 0", maxWidth: "64ch", lineHeight: 1.6 }}>
            Point Vance at a folder. It classifies what it finds, scans it for risk, and registers it.
            Nothing is trusted on sight: every import gets a verdict, and a blocked one can never run.
          </p>
        </header>

        {!imp.available && (
          <div className="v-card" style={{ padding: "16px 18px", marginBottom: 20, border: "0.5px solid color-mix(in srgb, var(--warning) 40%, transparent)", background: "color-mix(in srgb, var(--warning) 6%, var(--surface))" }}>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink)", marginBottom: 3 }}>
              Importing is not available on this build.
            </div>
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.55 }}>
              The import service is not wired here yet. When it is, this page will scan folders and list what you bring in.
            </div>
          </div>
        )}

        {/* Drop zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); if (imp.available) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={imp.available ? onDrop : (e) => e.preventDefault()}
          className="v-import-drop"
          data-dragging={dragging ? "true" : "false"}
          data-disabled={imp.available ? "false" : "true"}
          aria-disabled={!imp.available}
        >
          <div style={{
            width: 46, height: 46, borderRadius: 12,
            background: "var(--bg-2)", border: "0.5px solid var(--border)",
            display: "flex", alignItems: "center", justifyContent: "center",
            color: dragging ? "var(--ink)" : "var(--ink-3)",
          }}>
            <IconUpload size={22} stroke={1.5} />
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 300, fontSize: 24, color: "var(--ink)", margin: "12px 0 4px", letterSpacing: "-0.01em" }}>
            {dragging ? "Drop to scan" : "Drag a folder here"}
          </div>
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 12.5, color: "var(--ink-3)", margin: 0, maxWidth: "42ch", lineHeight: 1.5 }}>
            Vance scans it before anything runs.
          </p>

          <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap", justifyContent: "center" }}>
            <button
              className="v-btn v-btn--ghost v-focus"
              onClick={() => void onChooseFolder()}
              disabled={!imp.available || imp.scanning}
              style={{ fontSize: 12.5 }}
            >
              <span className="v-btn-icon"><IconFolderPlus size={15} stroke={1.6} /></span>
              Choose a folder
            </button>
          </div>
        </div>

        {/* AI scan a folder: manual path + scan */}
        <section style={{ marginTop: 16 }}>
          <SectionLabel hint="Paste a path and let Vance scan it">AI scan a folder</SectionLabel>
          <div className="v-card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                ref={inputRef}
                value={path}
                onChange={(e) => setPath(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") onAiScan(); }}
                placeholder="C:\\path\\to\\folder"
                spellCheck={false}
                disabled={!imp.available || imp.scanning}
                className="v-focus"
                style={{
                  flex: 1, minWidth: 220,
                  fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--ink)",
                  background: "var(--surface)", border: "0.5px solid var(--border-2)",
                  borderRadius: "var(--r-control)", padding: "9px 12px", outline: "none",
                }}
              />
              <button
                className="v-btn v-btn--primary v-focus"
                onClick={onAiScan}
                disabled={!imp.available || imp.scanning || !path.trim()}
                style={{ fontSize: 12.5 }}
              >
                <span className="v-btn-icon"><IconSparkles size={15} stroke={1.6} /></span>
                {imp.scanning ? "Scanning…" : "AI scan"}
              </button>
            </div>
            {imp.error && (
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--error)", margin: "10px 2px 0", lineHeight: 1.5 }}>
                {imp.error}
              </p>
            )}
          </div>
        </section>

        {/* Last scan result, surfaced prominently so the verdict is seen. */}
        {lastResult && (
          <section style={{ marginTop: 24 }}>
            <SectionLabel>Latest scan</SectionLabel>
            <RegistryRow item={lastResult} onSetEnabled={imp.setEnabled} onRemove={imp.remove} highlight />
          </section>
        )}

        {/* Registry */}
        <section style={{ marginTop: 24 }}>
          <SectionLabel hint={imp.registry.length ? `${imp.registry.length} registered` : undefined}>Registered</SectionLabel>
          {imp.registry.length === 0 ? (
            <div style={{
              padding: "40px 24px", textAlign: "center",
              border: "0.5px dashed var(--border)", borderRadius: 16, background: "var(--surface)",
            }}>
              <p style={{ fontFamily: "var(--font-ui)", fontSize: 13, color: "var(--ink-3)", margin: 0, lineHeight: 1.55 }}>
                Nothing imported yet. Drag a folder above, or scan one.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {imp.registry.map((item) => (
                <RegistryRow key={item.id} item={item} onSetEnabled={imp.setEnabled} onRemove={imp.remove} />
              ))}
            </div>
          )}
        </section>

        {/* Sign-in note: the hook tolerates localhost single-user, so this is gentle. */}
        {!session && (
          <p style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-3)", margin: "16px 2px 0", lineHeight: 1.5 }}>
            You are not signed in. On a local machine Vance still resolves you as the single user.
          </p>
        )}
      </div>
    </ScrollArea>
  );
}

/* ── registry row ──────────────────────────────────────────────────────────── */

function RegistryRow({
  item,
  onSetEnabled,
  onRemove,
  highlight,
}: {
  item: ImportItem;
  onSetEnabled: (id: string, enabled: boolean) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
  highlight?: boolean;
}) {
  const meta = verdictMeta(item.verdict);
  const blocked = item.verdict === "BLOCK";
  const [removing, setRemoving] = useState(false);

  return (
    <div
      className="v-card"
      style={{
        padding: "14px 16px",
        border: `0.5px solid ${meta.border}`,
        background: meta.bg,
        ...(highlight ? { boxShadow: "var(--shadow-1)" } : {}),
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div
          aria-hidden
          style={{
            width: 32, height: 32, borderRadius: 8, flexShrink: 0,
            background: meta.bg, border: `0.5px solid ${meta.border}`,
            display: "flex", alignItems: "center", justifyContent: "center", color: meta.tone,
          }}
        >
          <meta.Icon size={17} stroke={1.6} />
        </div>

        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--font-ui)", fontSize: 14, color: "var(--ink)", fontWeight: 500 }}>
              {item.name}
            </span>
            <span
              style={{
                fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.1em",
                textTransform: "uppercase", color: meta.tone,
                border: `0.5px solid ${meta.border}`, borderRadius: "var(--r-control)", padding: "1px 7px",
              }}
            >
              {meta.label}
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-4)" }}>
              {item.kind}
            </span>
          </div>

          {item.path && (
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-3)", marginTop: 4, wordBreak: "break-all" }}>
              {item.path}
            </div>
          )}

          {item.reasons.length > 0 && (
            <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 3 }}>
              {item.reasons.map((r, i) => (
                <li key={i} style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)", lineHeight: 1.5, display: "flex", gap: 7 }}>
                  <span aria-hidden style={{ color: meta.tone, flexShrink: 0 }}>·</span>
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          )}

          {blocked && (
            <div style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--error)", marginTop: 8, lineHeight: 1.5 }}>
              Blocked items are kept for the record but can never be enabled.
            </div>
          )}
        </div>

        {/* Controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
          {!blocked && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
              <span style={{ fontFamily: "var(--font-ui)", fontSize: 12, color: "var(--ink-2)" }}>
                {item.enabled ? "Enabled" : "Disabled"}
              </span>
              <RowToggle on={item.enabled} onChange={(next) => void onSetEnabled(item.id, next)} />
            </label>
          )}
          <button
            className="v-icon-btn v-tip v-focus"
            aria-label="Remove import"
            data-tip="Remove"
            disabled={removing}
            onClick={async () => { setRemoving(true); const ok = await onRemove(item.id); if (!ok) setRemoving(false); }}
          >
            <span className="v-icon-glyph"><IconTrash size={15} stroke={1.5} /></span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── shared bits ───────────────────────────────────────────────────────────── */

function RowToggle({ on, onChange }: { on: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      aria-pressed={on}
      className="v-focus"
      style={{
        width: 34, height: 20, borderRadius: 999,
        background: on ? "var(--ink)" : "var(--border-2)",
        border: "none", position: "relative", cursor: "pointer",
        transition: "background 150ms ease", flexShrink: 0,
      }}
    >
      <span style={{
        position: "absolute", left: on ? 16 : 2, top: 2, width: 16, height: 16,
        borderRadius: "50%", background: on ? "var(--bg)" : "var(--surface)",
        transition: "left 150ms ease",
      }} />
    </button>
  );
}

function SectionLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "0 2px 11px" }}>
      <span className="v-section-label">{children}</span>
      {hint && (
        <span style={{ fontFamily: "var(--font-ui)", fontSize: 11.5, color: "var(--ink-4)" }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function ImportStyles() {
  return (
    <style>{`
      .v-import-drop {
        display: flex; flex-direction: column; align-items: center; text-align: center;
        padding: 34px 24px;
        border: 1px dashed var(--border-2); border-radius: 16px;
        background: var(--surface);
        transition: border-color var(--dur-1, 150ms) var(--ease, ease),
                    background var(--dur-1, 150ms) var(--ease, ease);
      }
      .v-import-drop[data-dragging="true"] {
        border-color: var(--ink); background: var(--bg-2);
      }
      .v-import-drop[data-disabled="true"] { opacity: 0.55; }
    `}</style>
  );
}
