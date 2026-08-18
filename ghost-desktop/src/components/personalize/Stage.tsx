import { useMemo } from "react";
import { BooDock } from "../themes/boo/BooDock";
import { getPersonality, greetingFor } from "../../lib/identity/personalities";
import { resolveBooConfig } from "../../lib/identity/wardrobe";
import { useTheme } from "../../providers/useTheme";
import type { Identity } from "../../lib/identity/types";

export function Stage({ identity, hour }: { identity: Identity; hour: number }) {
  const theme = useTheme();
  const personality = useMemo(() => getPersonality(identity.personalityId), [identity.personalityId]);
  const displayName = identity.name.trim() || "Vance";
  const greeting = useMemo(() => greetingFor(personality, hour), [personality, hour]);
  // Dress Boo per the saved loadout (omitted slots fall back to native fit).
  const booConfig = useMemo(
    () => resolveBooConfig(theme.activeId, identity.wardrobe),
    [theme.activeId, identity.wardrobe]
  );

  return (
    <div className="pz-stage">
      <div className="pz-stage-center">
        <div className="pz-greeting" role="status">{greeting}</div>
        {/* Boo is centered + enlarged on the stage via the "stage" placement. */}
        <div className="pz-boo-anchor" aria-hidden>
          <BooDock configOverride={booConfig} placement="stage" />
        </div>
        <div className="pz-identity-label">{displayName}</div>
        <div className="pz-identity-sub">{personality.name}</div>
        <div className="pz-theme-name">{theme.activeTheme.name}</div>
      </div>
    </div>
  );
}
