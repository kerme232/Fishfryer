// Renders tools/website/og.html to website/og.jpg (1200×630), the picture shown when a link to
// fishfryer.org is shared. Needs Playwright with Chromium: node tools/website/make-og.cjs
const path = require("path");
const { chromium } = require("playwright");
(async () => {
  const root = path.resolve(__dirname, "../..");
  const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(`file://${path.join(root, "tools/website/og.html")}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(root, "website/og.jpg"), type: "jpeg", quality: 90 });
  await browser.close();
})();
