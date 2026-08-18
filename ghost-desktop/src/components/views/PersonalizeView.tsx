import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useIdentity } from "../../hooks/useIdentity";
import { Stage } from "../personalize/Stage";
import { IdentityPanel } from "../personalize/IdentityPanel";
import { ThemesPanel } from "../personalize/ThemesPanel";
import { WardrobePanel } from "../personalize/WardrobePanel";
import { SoundsPanel } from "../personalize/SoundsPanel";
import { CollectionPanel } from "../personalize/CollectionPanel";
import "../personalize/personalize.css";

type Chip = "identity" | "themes" | "wardrobe" | "sounds" | "collection";
const CHIPS: { id: Chip; label: string }[] = [
  { id: "identity", label: "Identity" },
  { id: "themes", label: "Themes" },
  { id: "wardrobe", label: "Wardrobe" },
  { id: "sounds", label: "Sounds" },
  { id: "collection", label: "Collection" },
];

export function PersonalizeView({ session }: { session: Session | null }) {
  const [chip, setChip] = useState<Chip>("identity");
  // Fixed hour at mount keeps greetings stable across re-renders (no Date in render path churn).
  const [hour] = useState(() => new Date().getHours());
  const { identity, update, writeState } = useIdentity(() => session?.access_token ?? null);

  return (
    <div className="pz-root">
      <Stage identity={identity} hour={hour} />

      <div className="pz-chips" role="tablist" aria-label="Personalize sections">
        {CHIPS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={chip === c.id}
            className={`pz-chip${chip === c.id ? " pz-chip--active" : ""}`}
            onClick={() => setChip(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      {chip === "identity" && <IdentityPanel identity={identity} update={update} writeState={writeState} />}
      {chip === "themes" && <ThemesPanel />}
      {chip === "wardrobe" && <WardrobePanel identity={identity} update={update} />}
      {chip === "sounds" && <SoundsPanel />}
      {chip === "collection" && <CollectionPanel identity={identity} />}
    </div>
  );
}
