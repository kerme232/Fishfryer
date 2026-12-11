// The toolbar popup: the terminal look, the chess.com game in the active tab (Inspect opens
// the Replay Theater on it, finding and analysing it if needed), the username lookup, and the
// recent games list. The popup is opened as popup.html?tab=<id> to read a given tab.

import { TAB_GAME } from "../mock-api.js";

export default async function popup({ context, ext, check, until, sleep, shots, path }) {
  const number = TAB_GAME.url.match(/(\d+)$/)[1];
  const gameUrl = `${TAB_GAME.url}?username=Tester`;
  const chessTab = await context.newPage();
  await chessTab.goto(gameUrl);
  const otherTab = await context.newPage();
  await otherTab.goto("https://www.chess.com/member/someone");

  // The popup closes itself once it has opened a page, as a real one does: each step opens it afresh.
  const errors = [];
  let pop = null;
  const openPopup = async (tabId = null) => {
    if (pop && !pop.isClosed()) await pop.close();
    pop = await context.newPage();
    pop.on("pageerror", (e) => errors.push(e.message));
    await pop.setViewportSize({ width: 320, height: 600 });
    await pop.goto(ext(`popup/popup.html${tabId ? `?tab=${tabId}` : ""}`));
    return pop;
  };
  await openPopup();
  await pop.evaluate(() => chrome.storage.sync.set({ username: "tester" }));
  const tabIdOf = (url) => pop.evaluate(async (u) => ((await chrome.tabs.query({})).find((t) => t.url === u) || {}).id, url);
  const chessId = await tabIdOf(gameUrl);
  const otherId = await tabIdOf("https://www.chess.com/member/someone");
  const status = () => pop.textContent("#status");
  const openFrom = async (action) => {
    const [opened] = await Promise.all([context.waitForEvent("page"), action()]);
    return opened;
  };
  const theaterStatus = (p) => p.textContent("#scanStatus").catch(() => "");

  // ---- the look --------------------------------------------------------------------------------
  await openPopup(chessId);
  check("popup: ready with no live game", await until(async () => (await status()) === "IDLE • READY", 4000), await status());
  const look = await pop.evaluate(async () => {
    await document.fonts.ready;
    const bad = [];
    for (const e of document.querySelectorAll("*")) {
      const cs = getComputedStyle(e);
      const name = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : e.className ? `.${String(e.className).split(" ")[0]}` : ""}`;
      const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map(parseFloat);
      if (radii.some((r) => r > 2)) bad.push(`${name} radius ${radii.join("/")}`);
      if (cs.boxShadow !== "none") bad.push(`${name} shadow`);
      if (/gradient/.test(cs.backgroundImage)) bad.push(`${name} gradient`);
    }
    const mono = ["#status", "#tabMeta", "#user"].filter((s) => {
      const cs = getComputedStyle(document.querySelector(s));
      return !(cs.fontFamily.includes("JetBrains Mono") && cs.fontVariantNumeric.includes("tabular-nums"));
    });
    return {
      bad, mono,
      width: Math.round(document.body.getBoundingClientRect().width),
      bg: getComputedStyle(document.body).backgroundColor,
      font: [...document.fonts].some((f) => f.family.replace(/"/g, "") === "JetBrains Mono" && f.status === "loaded"),
      footer: !!document.querySelector("p.foot, footer"),
      theme: !!document.querySelector('link[href*="theme.css"]'),
      ready: getComputedStyle(document.getElementById("status")).color,
      faint: getComputedStyle(document.documentElement).getPropertyValue("--faint").trim(),
    };
  });
  check("popup: 320px on #121214, no footer, no old theme", look.width === 320 && look.bg === "rgb(18, 18, 20)" && !look.footer && !look.theme, JSON.stringify(look));
  check("popup: no corner over 2px, no shadows, no gradients", look.bad.length === 0, look.bad.slice(0, 5).join("; "));
  check("popup: status and numbers in JetBrains Mono with tabular figures", look.font && look.mono.length === 0, JSON.stringify(look.mono));
  check("popup: ready is muted emerald", look.ready === "rgb(79, 184, 138)", look.ready);
  check("popup: labels in a grey that passes 4.5:1 (--faint #8a8a93)", look.faint === "#8a8a93", look.faint);

  // ---- the game in the active tab --------------------------------------------------------------------
  check("popup: reads the finished game in this tab", await until(() => pop.isVisible("#tabBox"), 3000) &&
    (await pop.innerText("#tabPlayers")).replace(/\s+/g, " ").trim() === "Tester vs TabH" &&
    (await pop.textContent("#tabMeta")) === `#${number}`, `${await pop.innerText("#tabPlayers")} | ${await pop.textContent("#tabMeta")}`);
  const pressed = () => pop.$eval('.pl[aria-pressed="true"]', (b) => b.dataset.side);
  check("…and picks your opponent's side, not yours", (await pressed()) === "b");
  check("…with one primary action", (await pop.textContent("#inspect")) === "Inspect Game in Replay Theater ↗" && !(await pop.isDisabled("#inspect")));
  if (shots) await pop.screenshot({ path: path.join(shots, "popup.png"), clip: { x: 0, y: 0, width: 320, height: await pop.evaluate(() => document.body.scrollHeight) } });

  // White's side first: Tester's archive doesn't have this game (and nothing here has analysed
  // it yet), and the theater says so.
  await pop.click('.pl[data-side="w"]');
  check("popup: a name switches the side", (await pressed()) === "w");
  let theater = await openFrom(() => pop.click("#inspect"));
  check("…and a game missing from that archive is reported, not guessed",
    await until(async () => /isn't among Tester's finished standard games of the last 3 months/.test(await theaterStatus(theater)), 15000), await theaterStatus(theater));
  await theater.close();

  // TabH's side: not in this computer's cache, so the theater finds it in TabH's archive and analyses it.
  await openPopup(chessId);
  await until(() => pop.isVisible("#tabBox"), 3000);
  check("popup: opens on the opponent's side again", (await pressed()) === "b");
  theater = await openFrom(() => pop.click("#inspect"));
  check("Inspect opens the theater on that game", theater.url() === ext(`ui/theater.html?user=TabH&inspect=live-${number}`), theater.url());
  const shown = await until(async () => /^TabH · Black/.test(await theater.textContent("#vSubject").catch(() => "")) &&
    new RegExp(`Game #${number} against Tester`).test(await theaterStatus(theater)), 180000, 250);
  check("…which finds it in the archive, analyses it and shows TabH's side", shown, `${await theater.textContent("#vSubject").catch(() => "")} | ${await theaterStatus(theater)}`);
  check("…with an honest level, not a verdict", /^(TYPICAL|UNUSUAL|V\.UNUSUAL|FEW MOVES|NO RATING)$/.test(await theater.textContent("#vTag")), await theater.textContent("#vTag"));
  await theater.close();

  // ---- recent games ----------------------------------------------------------------------------------
  await openPopup(chessId);
  await until(async () => (await pop.$$("#recent .r")).length > 0, 3000);
  const first = await pop.$eval("#recent .r", (b) => ({ sub: b.querySelector(".sub").textContent, vs: b.querySelector(".vs").textContent, rt: b.querySelector(".rt").textContent, tag: b.querySelector(".tag").textContent }));
  check("popup: the inspected game heads the recent list", first.sub === "TabH" && first.vs === " vs Tester" && first.rt === "1250" && /^(TYPICAL|UNUSUAL|V\.UNUSUAL|FEW MOVES|NO RATING)$/.test(first.tag), JSON.stringify(first));
  check("…three rows at most", (await pop.$$("#recent .r")).length <= 3);
  check("…and the tab's game shows its level", (await pop.textContent("#tabMeta")) === `#${number}${first.tag}`, await pop.textContent("#tabMeta"));
  const rowFont = await pop.$eval("#recent .rt", (e) => getComputedStyle(e).fontFamily.includes("JetBrains Mono") && getComputedStyle(e).fontVariantNumeric.includes("tabular-nums"));
  check("…ratings in JetBrains Mono with tabular figures", rowFont);
  if (shots) await pop.screenshot({ path: path.join(shots, "popup-recent.png"), clip: { x: 0, y: 0, width: 320, height: await pop.evaluate(() => document.body.scrollHeight) } });
  theater = await openFrom(() => pop.click("#recent li:first-child .r"));
  check("a recent row opens the theater on that game", theater.url() === ext(`ui/theater.html?user=TabH&game=live-${number}`), theater.url());
  check("…selected, without analysing again", await until(async () => /^TabH · Black/.test(await theater.textContent("#vSubject").catch(() => "")), 8000) &&
    (await theater.getAttribute("#games .g[aria-current='true']", "disabled")) === null);
  await theater.close();

  // Inspect again: analysed before, so it shows at once.
  await openPopup(chessId);
  await until(() => pop.isVisible("#tabBox"), 3000);
  theater = await openFrom(() => pop.click("#inspect"));
  check("Inspect on an analysed game shows it at once", await until(async () => new RegExp(`Game #${number}, analysed before`).test(await theaterStatus(theater)), 8000), await theaterStatus(theater));
  await theater.close();

  // ---- other tabs ------------------------------------------------------------------------------------
  await openPopup(otherId);
  await until(async () => (await status()) === "IDLE • READY", 4000);
  await sleep(300);
  check("popup: no game box on a page that isn't a game", await pop.isHidden("#tabBox"));

  // ---- archive lookup --------------------------------------------------------------------------------
  await pop.fill("#user", "x");
  await pop.press("#user", "Enter");
  check("popup: a bad username is refused in place", (await pop.isVisible("#lookupError")) && (await pop.getAttribute("#user", "aria-invalid")) === "true");
  await pop.fill("#user", "Student");
  theater = await openFrom(() => pop.click("#scan"));
  check("Scan opens the theater and scans that player", theater.url() === ext("ui/theater.html?user=Student&scan=1"), theater.url());
  check("…reading their archive", await until(async () => /^Latest 2 (\w+ )?games:/.test(await theaterStatus(theater)), 30000, 250), await theaterStatus(theater));
  await theater.close();
  check("popup: no script errors", errors.length === 0, errors.slice(0, 3).join(" | "));

  // ---- the killswitch --------------------------------------------------------------------------------
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/333");
  await openPopup(chessId);
  const liveId = await tabIdOf("https://www.chess.com/game/live/333");
  check("popup: a live game in another tab locks it too", await until(async () => (await status()) === "LOCKED • LIVE GAME", 4000) &&
    /Everything stays off until it ends, in every tab/.test(await pop.textContent("#lockText")), `${await status()} | ${await pop.textContent("#lockText")}`);
  check("…with no Inspect, Scan or recent rows to click", (await pop.isHidden("#tabBox")) && (await pop.isDisabled("#scan")) &&
    (await pop.$$eval("#recent .r", (bs) => bs.every((b) => b.disabled))));
  const amber = await pop.$eval("#status", (e) => getComputedStyle(e).color);
  check("…in amber", amber === "rgb(251, 179, 21)", amber);
  await openPopup(liveId);
  await until(async () => (await status()) === "LOCKED • LIVE GAME", 4000);
  check("popup: on the live game's own tab, no extra note", /^Locked: a game clock is running in a chess.com tab\.$/.test(await pop.textContent("#lockText")), await pop.textContent("#lockText"));
  if (shots) await pop.screenshot({ path: path.join(shots, "popup-locked.png"), clip: { x: 0, y: 0, width: 320, height: await pop.evaluate(() => document.body.scrollHeight) } });
  await live.close();
  await openPopup(chessId);
  check("popup: ready again once the game tab closes", await until(async () => (await status()) === "IDLE • READY", 5000) && await until(() => pop.isVisible("#tabBox"), 2000), await status());

  if (!pop.isClosed()) await pop.close();
  await chessTab.close();
  await otherTab.close();
}
