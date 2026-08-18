import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";

const OUT = "screenshots/sprint-liveness";
const VIEWPORT = { width: 1440, height: 900 };

const SHOTS = [
  { theme: "vance", view: "home",      file: "home-vance.png" },
  { theme: "night", view: "home",      file: "home-night.png" },
  { theme: "vance", view: "settings",  file: "settings-personalization-vance.png" },
  { theme: "night", view: "settings",  file: "settings-personalization-night.png" },
  { theme: "vance", view: "agents",    file: "agents-team-vance.png" },
  { theme: "night", view: "agents",    file: "agents-team-night.png" },
  { theme: "studio", view: "home",     file: "home-studio.png" },
  { theme: "garden", view: "home",     file: "home-garden.png" },
  { theme: "library", view: "home",    file: "home-library.png" },
];

async function main() {
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();

  for (const shot of SHOTS) {
    await page.goto("http://localhost:4173/", { waitUntil: "networkidle", timeout: 15000 });
    await page.evaluate(({ theme, view }) => {
      try { localStorage.setItem("vance:active-theme-id", theme); } catch {}
      try { localStorage.setItem("ghost:last_view", view); } catch {}
    }, shot);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/${shot.file}`, fullPage: false });
    console.log("captured", shot.file);
  }

  await ctx.close();
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
