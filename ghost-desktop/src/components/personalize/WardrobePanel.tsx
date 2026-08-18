import { ITEMS, type WardrobeItem, type WardrobeSlot } from "../../lib/identity/wardrobe";
import { getCurrentTier, tierRank } from "../../lib/identity/entitlements";
import type { Identity } from "../../lib/identity/types";

const SLOTS: { id: WardrobeSlot; label: string }[] = [
  { id: "worn", label: "Worn" },
  { id: "held", label: "Held" },
  { id: "ground", label: "Ground" },
  { id: "fx", label: "Effects" },
];

// Free items are always available. Plan / milestone items unlock with a paid
// tier (companion or higher). Mirrors the personality gate in IdentityPanel.
function isItemUnlocked(item: WardrobeItem): boolean {
  if (item.source === "free" || item.source === "egg" || item.source === "seasonal") return true;
  return tierRank(getCurrentTier()) >= tierRank("companion");
}

export function WardrobePanel({
  identity,
  update,
}: {
  identity: Identity;
  update: (patch: Partial<Identity>) => void;
}) {
  const loadout = identity.wardrobe ?? {};

  const setSlot = (slot: WardrobeSlot, itemId: string | undefined) => {
    const next = { ...loadout };
    if (itemId) next[slot] = itemId;
    else delete next[slot];
    update({ wardrobe: next });
  };

  return (
    <div className="pz-panel">
      <h3>Wardrobe</h3>
      <p style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.5, margin: "0 0 4px" }}>
        Dress your Boo. Empty slots keep the theme's native fit.
      </p>

      {SLOTS.map((slot) => {
        const items = ITEMS.filter((i) => i.slot === slot.id);
        const selected = loadout[slot.id];
        const isNative = !selected;
        return (
          <div key={slot.id} className="pz-slot-section">
            <div className="pz-field-label">{slot.label}</div>
            <div className="pz-grid2">
              <button
                type="button"
                className={`pz-opt pz-opt--native${isNative ? " pz-opt--active" : ""}`}
                onClick={() => setSlot(slot.id, undefined)}
                aria-pressed={isNative}
                title="Use the theme's own look for this slot"
              >
                Native fit
              </button>
              {items.map((item) => {
                const unlocked = isItemUnlocked(item);
                const active = selected === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`pz-opt${active ? " pz-opt--active" : ""}${unlocked ? "" : " pz-opt--locked"}`}
                    title={`From the ${item.themeOrigin} look`}
                    onClick={() => {
                      if (unlocked) setSlot(slot.id, item.id);
                    }}
                    aria-pressed={active}
                  >
                    {item.name}
                    {!unlocked && <span className="pz-opt-badge">PRO</span>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
