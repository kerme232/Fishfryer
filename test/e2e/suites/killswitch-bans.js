// The killswitch and the ban tracker.

import { houseStyle } from "../house-style.js";

export default async function killswitchAndBans({ context, api, ext, check, until, sleep, shots, path }) {
  // ---- the ban tracker page, unlocked -------------------------------------------
  const bans = await context.newPage();
  await bans.goto(ext("ui/bans.html"));
  const lockShown = () => bans.evaluate(() => !document.getElementById("lock").hidden);
  // The toolbar: the icon Chrome last took (the background notes it once Chrome accepts it),
  // the tooltip, and any badge text (there should never be any).
  const toolbar = (tabId) => bans.evaluate(async (tabId) => ({
    icon: (await chrome.storage.session.get("toolbarIcon")).toolbarIcon,
    title: await chrome.action.getTitle({}),
    badge: await chrome.action.getBadgeText({}) + (tabId == null ? "" : await chrome.action.getBadgeText({ tabId })),
  }), tabId);
  const toolbarIs = (icon, tabId) => until(async () => {
    const t = await toolbar(tabId);
    return t.icon === icon && t.badge === "" && (icon === "locked" ? /locked while a live game/.test(t.title) : t.title === "FishFryer");
  }, 3000);
  const lockState = () => bans.evaluate(() => chrome.runtime.sendMessage({ type: "get-lock" }));

  check("starts unlocked with no chess.com tabs", await until(async () => (await lockState()).locked === false));
  check("lock bar hidden when unlocked", !(await lockShown()));
  check("the button says what it does: Check opponents", (await bans.textContent("#scan")).trim() === "Check opponents", await bans.textContent("#scan"));
  check("the toolbar shows the full-colour icon", await toolbarIs("active"), JSON.stringify(await toolbar()));

  // ---- a profile page does not lock ----------------------------------------------
  const member = await context.newPage();
  await member.goto("https://www.chess.com/member/someone");
  await sleep(1500);
  check("a profile page does not lock", (await lockState()).locked === false);
  await member.close();

  // ---- a live game locks -----------------------------------------------------------
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  check("a live game locks within 2 s", await until(async () => (await lockState()).locked, 2000));
  const lock1 = await lockState();
  check("the lock names the live tab and why", lock1.tabs.length === 1 && /^\/game\/live\/111$/.test(lock1.tabs[0].path), JSON.stringify(lock1));
  check("the toolbar icon turns grey with the padlock, no badge", await toolbarIs("locked", lock1.tabs[0] && lock1.tabs[0].tabId),
    JSON.stringify(await toolbar(lock1.tabs[0] && lock1.tabs[0].tabId)));
  check("the ban tracker shows the pause bar", await until(lockShown, 3000));
  const bar = await bans.$eval("#lock", (e) => ({ edge: getComputedStyle(e).borderLeftColor, text: e.textContent }));
  check("…amber, saying why", bar.edge === "rgb(251, 179, 21)" && /^\s*Locked\b.*\bgame\b/i.test(bar.text), JSON.stringify(bar));

  // ---- a scan started while locked waits -------------------------------------------
  await bans.bringToFront();
  await bans.fill("#user", "tester");
  await bans.click("#scan");
  await sleep(2500);
  check("no API request while locked", api.count === 0, `requests: ${api.count}`);
  check("progress says paused", /paused/i.test(await bans.textContent("#progress")));
  check("…and Stop is offered while it waits", (await bans.isVisible("#stop")) && !(await bans.isVisible("#scan")));

  // ---- a stalled clock alone does not unlock (fail-safe) -----------------------------
  await live.evaluate(() => window.stallClock());
  await sleep(5500);
  check("a frozen clock with no result stays locked", (await lockState()).locked === true);

  // ---- the game ends: unlock, scan runs -----------------------------------------------
  await live.evaluate(() => window.endGame());
  check("game over unlocks within 6 s", await until(async () => !(await lockState()).locked, 6000));
  check("the toolbar icon is back in full colour", await toolbarIs("active"), JSON.stringify(await toolbar()));
  check("scan finishes", await until(async () => /^Done\./.test(await bans.textContent("#progress")), 15000), await bans.textContent("#progress"));
  check("…saying how the accounts were looked up", /looked up/.test(await bans.textContent("#progress")), await bans.textContent("#progress"));

  const table = (id) => bans.$$eval(`#${id} tbody tr`, (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  const fair = await table("fairTable");
  check("fair-play table lists CheatA then NewE", fair.map((r) => r[0]).join(",") === "CheatA,NewE", JSON.stringify(fair));
  check("CheatA: 3 rated games, record 1–2–0", fair[0] && fair[0][1] === "3" && fair[0][2] === "1–2–0", JSON.stringify(fair[0]));
  check("CheatA time controls", fair[0] && fair[0][3] === "blitz, rapid", JSON.stringify(fair[0]));
  check("unrated game left out", !fair.some((r) => r[1] === "4"));
  check("closed (other) lists ClosedB", (await table("closedTable")).map((r) => r[0]).join(",") === "ClosedB");
  check("not-found lists GhostD", (await table("missingTable")).map((r) => r[0]).join(",") === "GhostD");
  check("stats: 8 games, 5/5 checked, 2 closed, record 1–3–0",
    (await bans.textContent("#sGames")) === "8" && (await bans.textContent("#sOpps")) === "5 / 5" &&
    (await bans.textContent("#sFair")) === "2" && (await bans.textContent("#sRecord")) === "1–3–0",
    [await bans.textContent("#sGames"), await bans.textContent("#sOpps"), await bans.textContent("#sFair"), await bans.textContent("#sRecord")].join(" "));
  check("a 429 was waited out and retried", api.retried === 1 && api.statusOf("closedb") === 200);
  check("requests went one at a time", api.maxInFlight === 1, `max in flight: ${api.maxInFlight}`);
  const links = await bans.$$eval("#fairTable a:not(.analyse)", (as) => as.map((a) => a.href));
  check("links go to chess.com only", links.length === 4 && links.every((h) => h.startsWith("https://www.chess.com/")), JSON.stringify(links));
  const analyseLinks = await bans.$$eval("#fairTable a.analyse", (as) => as.map((a) => a.href));
  check("each row links to the game analysis page", analyseLinks.length === 2 && analyseLinks.every((h) => h.startsWith(ext("ui/game.html?user=tester&game="))), JSON.stringify(analyseLinks));
  const targets = await bans.$$eval("#fairTable a.analyse", (as) => as.map((a) => a.target));
  check("…in a new tab", targets.length === 2 && targets.every((t) => t === "_blank"), JSON.stringify(targets));
  check("accounts that no longer exist aren't links", (await bans.$$("#missingTable td:first-child a")).length === 0);
  await houseStyle(bans, check, {
    name: "ban tracker", sheets: "tokens.css,house.css,bans.css",
    mono: ["#sGames", "#sOpps", "#sFair", "#sRecord", "#progress", "#user", "#fairTable td.num"],
  });

  if (shots) await bans.screenshot({ path: path.join(shots, "bans.png"), fullPage: true });

  // ---- a second scan uses the cache ------------------------------------------------------
  const before = api.count;
  await bans.click("#scan");
  await until(async () => /^Done\./.test(await bans.textContent("#progress")) && !(await bans.isDisabled("#user")), 10000);
  check("second scan reads only the archive list and this month", api.count - before === 2, `requests: ${api.count - before}`);

  // ---- a live game mid-scan pauses it ------------------------------------------------------
  await bans.evaluate(() => chrome.storage.local.clear());
  api.delayMs = 400;
  await bans.uncheck("#rated");
  await bans.click("#scan");
  await until(() => api.count - before - 2 >= 3, 5000);
  const live2 = await context.newPage();
  await live2.goto("https://www.chess.com/game/live/333");
  await until(async () => (await lockState()).locked, 3000);
  check("…the check says it is paused", await until(async () => /paused/i.test(await bans.textContent("#progress")), 2000), await bans.textContent("#progress"));
  await sleep(600); // let the request already in flight finish
  const frozen = api.count;
  await sleep(2500);
  check("scan stops making requests while locked", api.count === frozen, `${frozen} -> ${api.count}`);
  await live2.close();
  check("closing the live tab unlocks", await until(async () => !(await lockState()).locked, 3000));
  // While it runs, the progress line and the tile count the same opponents.
  let counts = null;
  await until(async () => {
    counts = await bans.evaluate(() => [document.getElementById("progress").textContent, document.getElementById("sOpps").textContent]);
    return /Looking up opponents' accounts · \d+ of \d+/.test(counts[0]);
  }, 10000, 50);
  const lineN = counts && /· (\d+) of (\d+)/.exec(counts[0]);
  check("…the progress line and the tile agree", !!lineN && counts[1] === `${lineN[1]} / ${lineN[2]}`, JSON.stringify(counts));
  check("scan resumes and finishes", await until(async () => /^Done\./.test(await bans.textContent("#progress")), 15000), await bans.textContent("#progress"));
  const fair2 = await table("fairTable");
  check("with unrated games CheatA has 4 games", fair2[0] && fair2[0][1] === "4", JSON.stringify(fair2[0]));

  // ---- Stop keeps what was looked up ---------------------------------------------------------
  await bans.evaluate(() => chrome.storage.local.clear());
  await bans.click("#scan");
  await until(async () => /· [1-9]\d* of \d+ done/.test(await bans.textContent("#progress")), 10000, 50);
  await bans.click("#stop");
  const stopped = await until(async () => /^Stopped after \d+ of \d+ opponents/.test(await bans.textContent("#progress")), 3000);
  const stopText = await bans.textContent("#progress");
  const stoppedAt = Number((/^Stopped after (\d+)/.exec(stopText) || [])[1]);
  check("Stop ends the check and says how far it got", stopped && stoppedAt >= 1 && (await bans.isVisible("#scan")), stopText);
  check("…the tile shows the same number", (await bans.textContent("#sOpps")).startsWith(`${stoppedAt} / `), await bans.textContent("#sOpps"));
  const kept = await bans.evaluate(async () => Object.keys((await chrome.storage.local.get("statusCache")).statusCache || {}).length);
  check("…and the accounts looked up are kept for next time", kept === stoppedAt, `${kept} saved, stopped at ${stoppedAt}`);
  api.delayMs = 0;

  // ---- other page kinds ---------------------------------------------------------------------
  const finished = await context.newPage();
  await finished.goto("https://www.chess.com/game/live/222");
  await sleep(2000);
  // A game page counts as live while it loads (to be safe), so we check once it has loaded.
  check("a finished game page does not lock once loaded", (await lockState()).locked === false, JSON.stringify(await lockState()));
  check("…and the toolbar icon is in full colour once it has loaded", await toolbarIs("active"), JSON.stringify(await toolbar()));
  await finished.close();

  const lobby = await context.newPage();
  await lobby.goto("https://www.chess.com/play/online");
  check("the play lobby with clocks locks", await until(async () => (await lockState()).locked, 2000));
  check("…and the toolbar icon turns grey", await toolbarIs("locked"), JSON.stringify(await toolbar()));
  check("…for the play-page reason", (await lockState()).tabs.some((t) => t.reason === "play-page"));
  await lobby.goto("https://example.org/");
  check("leaving chess.com unlocks", await until(async () => !(await lockState()).locked, 12000));
  await lobby.close();

  const watch = await context.newPage();
  await watch.goto("https://www.chess.com/watch");
  check("ticking clocks lock on any page", await until(async () => (await lockState()).tabs.some((t) => t.reason === "clock-ticking"), 3000));
  await watch.evaluate(() => window.stallClock());
  check("…and unlock once they stop", await until(async () => !(await lockState()).locked, 7000));

  // reloading a live page keeps the lock
  await live.goto("https://www.chess.com/game/live/444");
  await until(async () => (await lockState()).locked, 2000);
  let flapped = false;
  const watchFlap = (async () => {
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      if (!(await lockState()).locked) flapped = true;
      await sleep(50);
    }
  })();
  await live.reload();
  await watchFlap;
  check("reloading a live game keeps the lock", !flapped);

  // ---- popup ------------------------------------------------------------------------------------
  const popup = await context.newPage();
  await popup.goto(ext("popup/popup.html"));
  check("popup says locked during a live game", await until(async () => (await popup.textContent("#status")) === "LOCKED • LIVE GAME" &&
    /^Locked: a game clock is running/.test(await popup.textContent("#lockText")), 3000), `${await popup.textContent("#status")} | ${await popup.textContent("#lockText")}`);
  check("popup remembers the username", (await popup.inputValue("#user")) === "tester");
  await live.close();
  check("popup turns ready when the game tab closes", await until(async () => (await popup.textContent("#status")) === "IDLE • READY" && (await popup.isHidden("#lockText")), 4000), await popup.textContent("#status"));
  await popup.close();

  // ---- unknown player ------------------------------------------------------------------------
  await bans.fill("#user", "nobody-here");
  await bans.click("#scan");
  check("unknown player gets a clear message", await until(async () => /no player named/.test(await bans.textContent("#error")), 5000), await bans.textContent("#error"));
}
