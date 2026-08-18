/**
 * Vance — Theme Personality dispatcher. Mounted once in AppShell.
 *
 * Reads the selected personality's overlay theme (falling back to the active
 * theme when none is selected) and renders the matching overlay component.
 * Every personality is position: fixed; inset: 0; pointer-events: none;
 * z-index: 1 (above background, below all interactive UI). Sub-elements
 * that should be hoverable opt in with their own pointer-events: auto.
 *
 * Key prop forces a full unmount/remount on theme switch so that listeners,
 * timers, and DOM elements from the previous theme never leak.
 */
import { useTheme } from "../../providers/useTheme";
import { identityStore } from "../../lib/identity/store";
import { getPersonality } from "../../lib/identity/personalities";
import { VancePersonality }   from "./personalities/VancePersonality";
import { NightPersonality }   from "./personalities/NightPersonality";
import { LibraryPersonality } from "./personalities/LibraryPersonality";
import { GardenPersonality }  from "./personalities/GardenPersonality";
import { StudioPersonality }  from "./personalities/StudioPersonality";
import { FlowerPersonality }  from "./personalities/FlowerPersonality";
import { CosmicPersonality }  from "./personalities/CosmicPersonality";
import { WarmPersonality }    from "./personalities/WarmPersonality";
import { OceanPersonality }   from "./personalities/OceanPersonality";
import { DarkPersonality }    from "./personalities/DarkPersonality";

export function ThemePersonality() {
  const themeId = useTheme().activeId;
  const personality = getPersonality(identityStore.get().personalityId);
  const overlayId = personality.overlayTheme ?? themeId;
  switch (overlayId) {
    case "vance":   return <VancePersonality   key="vance"   />;
    case "night":   return <NightPersonality   key="night"   />;
    case "library": return <LibraryPersonality key="library" />;
    case "garden":  return <GardenPersonality  key="garden"  />;
    case "studio":  return <StudioPersonality  key="studio"  />;
    case "flower":  return <FlowerPersonality  key="flower"  />;
    case "cosmic":  return <CosmicPersonality  key="cosmic"  />;
    case "warm":    return <WarmPersonality    key="warm"    />;
    case "ocean":   return <OceanPersonality   key="ocean"   />;
    case "dark":    return <DarkPersonality    key="dark"    />;
    default:        return null;
  }
}
