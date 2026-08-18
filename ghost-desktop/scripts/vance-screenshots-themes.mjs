import { chromium } from "playwright";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";

const OUT = "screenshots/sprint-themes";
const VIEWPORT = { width: 1440, height: 900 };

const THEMES = ["vance", "night", "library", "garden", "studio", "flower", "cosmic", "warm"];

async function main() {
  if (!existsSync(OUT)) await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  const page = await ctx.newPage();

  for (const theme of THEMES) {
    await page.goto("http://localhost:4173/", { waitUntil: "networkidle", timeout: 15000 });
    await page.evaluate((t) => {
      try { localStorage.setItem("vance:active-theme-id", t); } catch {}
      try { localStorage.setItem("ghost:last_view", "home"); } catch {}
    }, theme);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/home-${theme}.png`, fullPage: false });
    console.log("captured", `home-${theme}.png`);
  }

  await ctx.close();
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
