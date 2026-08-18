import { ThemeGallery } from "../themes/ThemeGallery";
import { useTheme } from "../../providers/useTheme";

export function ThemesPanel() {
  const theme = useTheme();
  return (
    <div className="pz-panel">
      <h3>Themes</h3>
      <ThemeGallery activeId={theme.activeId} onPick={(id) => theme.setActiveTheme(id)} />
    </div>
  );
}
