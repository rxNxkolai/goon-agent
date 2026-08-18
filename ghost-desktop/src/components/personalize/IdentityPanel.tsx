import { useState } from "react";
import { PERSONALITIES } from "../../lib/identity/personalities";
import { getCurrentTier, isPersonalityUnlocked } from "../../lib/identity/entitlements";
import { exportCard } from "../../lib/identity/vanceCard";
import { ownershipStore } from "../../lib/identity/ownership";
import type { Identity, Tone } from "../../lib/identity/types";

const TONES: { id: Tone; label: string }[] = [
  { id: "concise", label: "Crisp" },
  { id: "balanced", label: "Balanced" },
  { id: "detailed", label: "Detailed" },
];

const SAMPLE: Record<Tone, string> = {
  concise: "Done. Flight booked, window seat, saved you $40.",
  balanced: "All set. I booked the window seat and it came in $40 under your cap.",
  detailed: "All set. I compared three fares, took the window seat on the cheapest refundable option, and it landed $40 under your cap.",
};

export function IdentityPanel({
  identity,
  update,
  writeState,
}: {
  identity: Identity;
  update: (patch: Partial<Identity>) => void;
  writeState: string;
}) {
  const tier = getCurrentTier();
  const [cardCopied, setCardCopied] = useState(false);

  const exportVanceCard = async () => {
    const json = exportCard(identity, ownershipStore.getOwned(), ownershipStore.getDiscovered());
    try {
      await navigator.clipboard.writeText(json);
      setCardCopied(true);
      setTimeout(() => setCardCopied(false), 1600);
    } catch {
      /* clipboard blocked; the Collection panel offers a textarea fallback */
    }
  };

  return (
    <div className="pz-panel">
      <h3>Identity</h3>

      <div className="pz-field-label">Name</div>
      <input
        className="pz-input"
        value={identity.name}
        placeholder="Vance"
        onChange={(e) => update({ name: e.target.value })}
        aria-label="Agent name"
      />

      <div className="pz-field-label">Personality</div>
      <div className="pz-grid2">
        {PERSONALITIES.map((p) => {
          const unlocked = isPersonalityUnlocked(p, tier);
          const active = p.id === identity.personalityId;
          return (
            <button
              key={p.id}
              type="button"
              className={`pz-opt${active ? " pz-opt--active" : ""}${unlocked ? "" : " pz-opt--locked"}`}
              title={p.tagline}
              onClick={() => {
                if (unlocked) update({ personalityId: p.id });
              }}
              aria-pressed={active}
            >
              {p.name}
              {!unlocked && <span className="pz-opt-badge">{p.tier === "max" ? "MAX" : "PRO"}</span>}
            </button>
          );
        })}
      </div>

      <div className="pz-field-label">Tone</div>
      <div className="pz-tone-row">
        {TONES.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`pz-chip${identity.tone === t.id ? " pz-chip--active" : ""}`}
            onClick={() => update({ tone: t.id })}
            aria-pressed={identity.tone === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="pz-field-label">How {identity.name.trim() || "Vance"} will talk</div>
      <div className="pz-preview">{`"${SAMPLE[identity.tone]}"`}</div>

      <div className="pz-savestate">
        {writeState === "saving" && "Saving style..."}
        {writeState === "saved" && "Style saved to Vance."}
        {writeState === "queued" && "Style will sync when Vance wakes up."}
        {writeState === "error" && "Could not save style; will retry."}
      </div>

      <div className="pz-card-row" style={{ marginTop: 12 }}>
        <button type="button" className="pz-linkbtn" onClick={() => void exportVanceCard()}>
          {cardCopied ? "Vance Card copied" : "Export Vance Card"}
        </button>
      </div>
    </div>
  );
}
