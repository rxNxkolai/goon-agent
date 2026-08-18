import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "./providers/ThemeProvider";
import { App } from "./App";
import { AppErrorBoundary } from "./components/system/AppErrorBoundary";
import { VanceOverlay } from "./components/overlay/VanceOverlay";
import { ScreenViewVignette } from "./components/overlay/ScreenViewVignette";
import "./index.css";

// The overlay window loads this same renderer with ?overlay=true. In that mode
// we render the compact overlay (not the full app shell) and force a transparent
// page so the frameless transparent window shows only the overlay card.
const params = new URLSearchParams(window.location.search);
const isOverlay = params.get("overlay") === "true";
// The screen-view window loads the same renderer with ?screenview=true to paint
// the full-desktop breathing "Vance is viewing your screen" signal.
const isScreenView = params.get("screenview") === "true";
if (isOverlay) {
  document.documentElement.classList.add("overlay-root");
  document.body.classList.add("overlay-root");
}
if (isScreenView) {
  document.documentElement.classList.add("screenview-root");
  document.body.classList.add("screenview-root");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <ThemeProvider>
        {isScreenView ? <ScreenViewVignette /> : isOverlay ? <VanceOverlay /> : <App />}
      </ThemeProvider>
    </AppErrorBoundary>
  </StrictMode>
);
