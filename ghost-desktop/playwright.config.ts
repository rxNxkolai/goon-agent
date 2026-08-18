/**
 * Playwright config — Ghost Desktop smoke tests.
 *
 * Strategy: target the Vite dev server at localhost:5173 in a Chromium
 * browser (not Electron). This avoids the electron driver complexity while
 * still exercising all React components. Electron-only surfaces (native
 * menus, IPC preload) are documented as manual in BETA_SCENARIO_COVERAGE.md.
 *
 * Start the dev server before running:
 *   npm run dev   (in a separate terminal, or use webServer config below)
 *
 * Run:
 *   npx playwright test tests/e2e/smoke.spec.ts --reporter=list
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 0,
  reporter: [["list"]],

  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    // Intercept all backend calls so tests never need a running FastAPI server.
    // Individual tests may add more specific route intercepts.
    bypassCSP: true,
    ignoreHTTPSErrors: true,
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  // Start the Vite dev server automatically when running Playwright.
  // If it's already running, Playwright will reuse it.
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "ignore",
  },
});
