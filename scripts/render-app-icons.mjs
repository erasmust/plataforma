// Draws the icons of the installed app (M6-40) from brand/, with the browser
// of the e2e tests. Run it again if the logo or its colours change:
//   node scripts/render-app-icons.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const root = join(import.meta.dirname, "..");
const symbol = readFileSync(join(root, "brand/logo/isotipo.svg"), "utf8");
const { color } = JSON.parse(
  readFileSync(join(root, "brand/tokens.json"), "utf8"),
);
const surface = color.light.neutral.surface.$value;

// Android cuts a maskable icon down to a circle of 80 % of its width at the
// smallest, and iPhone rounds the corners. 62 % keeps the symbol inside.
const ICONS = [
  { file: "public/images/app/icon-192.png", size: 192, share: 1 },
  { file: "public/images/app/icon-512.png", size: 512, share: 1 },
  {
    file: "public/images/app/maskable-192.png",
    size: 192,
    share: 0.62,
    background: surface,
  },
  {
    file: "public/images/app/maskable-512.png",
    size: 512,
    share: 0.62,
    background: surface,
  },
  {
    file: "src/app/apple-icon.png",
    size: 180,
    share: 0.76,
    background: surface,
  },
];

const browser = await chromium.launch({ channel: "chromium" });
try {
  const page = await browser.newPage();
  for (const { file, size, share, background = "transparent" } of ICONS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>body{margin:0;height:100vh;display:grid;place-items:center;background:${background}}svg{width:${share * 100}vw;height:auto}</style>${symbol}`,
    );
    await page.screenshot({
      path: join(root, "apps/web", file),
      omitBackground: true,
    });
  }
} finally {
  await browser.close();
}
