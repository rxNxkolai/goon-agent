import { useMemo, useState } from "react";
import { useCollection } from "../../hooks/useCollection";
import {
  allCollectibles,
  collectibleState,
  currentTier,
  milestoneRequirementFor,
  type CollectibleEntry,
  type CollectibleState,
} from "../../lib/identity/collection";
import { exportCard, importCard } from "../../lib/identity/vanceCard";
import type { Identity } from "../../lib/identity/types";

// Small label per state, shown as a corner badge (omitted for plain owned).
function stateBadge(state: CollectibleState, entry: CollectibleEntry, tier: string): string | null {
  switch (state) {
    case "plan-locked":
      return tier === "free" && entry.tier === "max" ? "MAX" : "PRO";
    case "milestone-locked":
      return "EARN";
    case "seasonal":
      return entry.season ?? "SEASON";
    case "egg":
      return "???";
    default:
      return null;
  }
}

// The line under the name, explaining how to get it (when not owned).
function tileHint(state: CollectibleState, entry: CollectibleEntry): string | null {
  if (state === "milestone-locked") return milestoneRequirementFor(entry.id) ?? "Earn through use";
  if (state === "seasonal") return entry.season ? `Returns in ${entry.season}` : "Limited window";
  if (state === "plan-locked") return entry.tier === "max" ? "Max plan" : "Companion plan";
  if (state === "egg") return "Hidden until you find it";
  return null;
}

export function CollectionPanel({ identity }: { identity: Identity }) {
  const { owned, discovered, unlockNote, dismissNote } = useCollection();
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const [importMsg, setImportMsg] = useState("");

  const tier = currentTier();
  const ownedSet = useMemo(() => new Set(owned), [owned]);
  const discoveredSet = useMemo(() => new Set(discovered), [discovered]);

  const entries = useMemo(() => {
    return allCollectibles().map((entry) => {
      const state = collectibleState(entry, { owned: ownedSet, discovered: discoveredSet, tier });
      return { entry, state };
    });
  }, [ownedSet, discoveredSet, tier]);

  const total = entries.length;
  const discoveredCount = entries.filter(
    (e) => e.state === "owned" || discoveredSet.has(e.entry.id)
  ).length;
  const pct = total === 0 ? 0 : Math.round((discoveredCount / total) * 100);

  const onExport = async () => {
    const json = exportCard(identity, owned, discovered);
    try {
      await navigator.clipboard.writeText(json);
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 1600);
    } catch {
      // Clipboard blocked: fall back to showing the JSON for manual copy.
      setImportOpen(true);
      setImportText(json);
      setImportMsg("Copy the text above to save your Vance Card.");
    }
  };

  const onImport = () => {
    const result = importCard(importText);
    if (result.ok) {
      setImportMsg(
        `Card read: ${result.value.owned.length} owned, ${result.value.discovered.length} discovered.`
      );
    } else {
      setImportMsg(result.error);
    }
  };

  return (
    <div className="pz-panel">
      <div className="pz-collection-head">
        <h3 style={{ margin: 0 }}>Collection</h3>
        <span className="pz-progress-count">
          {discoveredCount}/{total} discovered
        </span>
      </div>
      <div className="pz-progress-track" aria-hidden>
        <div className="pz-progress-fill" style={{ width: `${pct}%` }} />
      </div>

      {unlockNote && (
        <div className="pz-note" role="status">
          <span>{unlockNote}</span>
          <button type="button" className="pz-note-x" aria-label="Dismiss" onClick={dismissNote}>
            ×
          </button>
        </div>
      )}

      <div className="pz-collect-grid">
        {entries.map(({ entry, state }) => {
          const isOwned = state === "owned";
          const isEgg = state === "egg";
          const badge = stateBadge(state, entry, tier);
          const hint = tileHint(state, entry);
          const displayName = isEgg ? "???" : entry.name;
          const cls = [
            "pz-collect-tile",
            isOwned ? "pz-collect-tile--owned" : "",
            !isOwned && !isEgg ? "pz-collect-tile--locked" : "",
            isEgg ? "pz-collect-tile--egg" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <div key={entry.id} className={cls} title={entry.name}>
              {badge && (
                <span
                  className={`pz-collect-badge${
                    state === "seasonal" || state === "egg" || state === "milestone-locked"
                      ? " pz-collect-badge--state"
                      : ""
                  }`}
                >
                  {badge}
                </span>
              )}
              <span className="pz-collect-name">{displayName}</span>
              {hint && <span className="pz-collect-req">{hint}</span>}
            </div>
          );
        })}
      </div>

      <div className="pz-field-label">Vance Card</div>
      <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.5, margin: "0 0 4px" }}>
        Export your setup as a portable card, or paste one in to read it back.
      </p>
      <div className="pz-card-row">
        <button type="button" className="pz-btn pz-btn--primary" onClick={() => void onExport()}>
          {copyState === "copied" ? "Copied" : "Export Vance Card"}
        </button>
        <button type="button" className="pz-btn" onClick={() => setImportOpen((v) => !v)}>
          {importOpen ? "Hide import" : "Import"}
        </button>
      </div>

      {importOpen && (
        <>
          <textarea
            className="pz-card-area"
            value={importText}
            placeholder="Paste Vance Card JSON here"
            aria-label="Vance Card JSON"
            onChange={(e) => setImportText(e.target.value)}
          />
          <div className="pz-card-row">
            <button type="button" className="pz-btn" onClick={onImport} disabled={!importText.trim()}>
              Read card
            </button>
          </div>
        </>
      )}

      {importMsg && <div className="pz-savestate">{importMsg}</div>}
    </div>
  );
}
