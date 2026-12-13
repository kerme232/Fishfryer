// The extension as shipped, switched off (shared/available.js): every FishFryer page shows only
// "Coming Soon" and a link to the source, the engine and the chess.com requests refuse to start,
// and nothing is asked of chess.com, not even on its own pages. Runs in a browser of its own.

import { SOURCE_URL } from "../../../shared/available.js";
import { pages } from "../mock-pages.js";

const PAGES = ["popup/popup.html", "ui/game.html", "ui/player.html", "ui/bans.html", "ui/theater.html"];

export default async function comingSoon({ chromium, root, check, until, shots, path, fs, os }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "fishfryer-off-"));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    ...(shots ? { deviceScaleFactor: 2, viewport: { width: 980, height: 700 } } : {}),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
  });
  const apiCalls = [];
  await context.route("https://api.chess.com/**", (route) => {
    apiCalls.push(route.request().url());
    return route.fulfill({ status: 404, body: "" });
  });
  await context.route(/^https:\/\/(www\.)?chess\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: pages[new URL(route.request().url()).pathname] || "" })
  );

  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const ext = (p) => `chrome-extension://${new URL(worker.url()).host}/${p}`;

    for (const file of PAGES) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(ext(file));
      await until(() => page.evaluate(() => !!document.getElementById("ffComingSoon")), 4000);
      await page.waitForTimeout(300);
      const s = await page.evaluate(() => {
        const box = document.getElementById("ffComingSoon");
        const a = box && box.querySelector("a");
        return {
          shown: !!box && box.getBoundingClientRect().height > 0,
          text: box ? box.innerText.replace(/\s+/g, " ").trim() : "",
          href: a ? a.href : "",
          rest: [...document.body.children].filter((e) => e !== box).every((e) => getComputedStyle(e).display === "none"),
        };
      });
      check(
        `${file}, switched off: shows only "Coming Soon" and "Inspect GitHub Source"`,
        s.shown && s.rest && s.text === "Coming Soon Inspect GitHub Source" && s.href === SOURCE_URL,
        `${s.text} ${s.href}`
      );
      check(`${file}, switched off: no page errors`, errors.length === 0, errors[0]);
      if (shots && (file.includes("popup") || file.includes("game"))) {
        await page.screenshot({ path: path.join(shots, `coming-soon-${path.basename(file, ".html")}.png`) });
      }
      if (file === "ui/game.html") {
        const r = await page.evaluate(async () => {
          const { Engine } = await import(chrome.runtime.getURL("engine/uci.js"));
          const { archives } = await import(chrome.runtime.getURL("api/chesscom.js"));
          const why = async (p) => p.then(() => "went ahead", (e) => e.message);
          const m = chrome.runtime.getManifest();
          return {
            engine: await why(new Engine().start()),
            api: await why(archives("someone")),
            manifest: { scripts: m.content_scripts || [], hosts: m.host_permissions || [], permissions: m.permissions },
          };
        });
        check("switched off: the engine refuses to start", /coming soon/i.test(r.engine), r.engine);
        check("switched off: chess.com requests are refused", /coming soon/i.test(r.api), r.api);
        check(
          "switched off: no content scripts and no access to any website",
          !r.manifest.scripts.length && !r.manifest.hosts.length && r.manifest.permissions.join() === "storage",
          JSON.stringify(r.manifest)
        );
      }
      await page.close();
    }

    // A live game on chess.com (the page the killswitch suite locks on): no FishFryer script
    // runs there, so nothing reports it.
    const page = await context.newPage();
    await page.goto("https://www.chess.com/game/live/111");
    await page.waitForTimeout(1500);
    const seen = await worker.evaluate(() => chrome.storage.session.get("liveTabs"));
    check("switched off: a chess.com tab gets no FishFryer script", !seen.liveTabs || Object.keys(seen.liveTabs).length === 0, JSON.stringify(seen));
    check("switched off: no requests to chess.com's API", apiCalls.length === 0, apiCalls[0]);
    await page.close();
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
