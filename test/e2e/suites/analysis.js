// Game analysis: listing finished games, running Stockfish, saved results, and the
// killswitch stopping the engine mid-analysis.

import { CURRENT_GAMES } from "../mock-api.js";

export default async function analysis({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  const rows = () => page.$$eval("#moves tbody tr", (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent.trim())));
  const engineOn = () => page.evaluate(() => document.body.dataset.engine === "on");
  const done = () => page.$$eval("#moves tbody tr:not(.pending)", (trs) => trs.length);
  const progress = () => page.textContent("#progressText");

  await page.goto(ext("ui/game.html?user=tester"));
  check("lists the player's finished games", await until(async () => (await page.$$("#games li")).length === 3, 8000));
  const opps = await page.$$eval("#games .opp", (els) => els.map((e) => e.textContent));
  check("newest first", /^vs GoodC/.test(opps[0]) && /^vs CheatA/.test(opps[2]), JSON.stringify(opps));
  check("no engine before anything is asked", !(await engineOn()));

  // ---- Fool's mate, quick depth -----------------------------------------------------------
  await page.click("#games li:nth-child(2) button");
  await page.selectOption("#depth", "quick");
  check("header shows both players", (await page.textContent("#whiteName")) === "Tester (1200)" && (await page.textContent("#blackName")) === "NewE (1250)");
  check("four moves waiting", (await rows()).length === 4 && (await done()) === 0);
  await page.click("#go");
  check("analysis finishes", await until(async () => /^Analysed all 5 positions/.test(await progress()), 30000), await progress());
  const fool = await rows();
  check("time per move from the clocks", fool.map((r) => r[2]).join(",") === "0.0 s,0.0 s,9.0 s,5.5 s", JSON.stringify(fool.map((r) => r[2])));
  check("2. g4 walks into mate: big loss, marked", fool[2][1] === "g4" && Number(fool[2][6]) >= 500 &&
    (await page.$eval("#moves tbody tr:nth-child(3) td:nth-child(7)", (td) => td.classList.contains("bad"))), JSON.stringify(fool[2]));
  check("2… Qh4# is the engine's move, rank 1, no loss", fool[3][4] === "Qh4#" && fool[3][5] === "1" && fool[3][6] === "0", JSON.stringify(fool[3]));
  check("the final position reads Checkmate", fool[3][3] === "Checkmate");
  check("the engine is switched off when done", await until(async () => !(await engineOn()), 2000));
  check("both players get totals", /Moves with a choice2/.test(await page.textContent("#totalsW")) && /Moves with a choice2/.test(await page.textContent("#totalsB")));

  // ---- saved results come back without the engine ----------------------------------------
  await page.reload();
  await until(async () => (await page.$$("#games li")).length === 3, 8000);
  let started = false;
  const watching = (async () => {
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      if (await engineOn()) started = true;
      await sleep(50);
    }
  })();
  await page.click("#games li:nth-child(2) button");
  check("saved analysis shows at once", await until(async () => /^Analysed all 5 positions/.test(await progress()), 2000), await progress());
  await watching;
  check("…without starting the engine", !started);
  check("depth choice remembered", (await page.inputValue("#depth")) === "quick");

  // ---- a live game mid-analysis switches the engine off -----------------------------------
  await page.selectOption("#depth", "standard");
  await page.click("#games li:nth-child(3) button"); // the Italian game, 21 positions
  check("the 20-move game is loaded", (await rows()).length === 20);
  await page.click("#go");
  await until(async () => (await done()) >= 3, 20000);
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  await page.bringToFront();
  check("live game: engine off within 1.5 s", await until(async () => !(await engineOn()), 1500));
  const frozenAt = await done();
  await sleep(2500);
  check("no positions analysed while locked", (await done()) === frozenAt, `${frozenAt} -> ${await done()}`);
  check("progress says paused", /^Paused at position/.test(await progress()), await progress());
  check("page shows the engine-off bar", await page.evaluate(() => !document.getElementById("lock").hidden));
  await live.close();
  check("game over: engine back on", await until(engineOn, 4000));
  check("analysis completes", await until(async () => /^Analysed all 21 positions/.test(await progress()), 60000), await progress());
  const italian = await rows();
  check("every move has a loss figure", italian.every((r) => r[6] !== ""), JSON.stringify(italian.filter((r) => r[6] === "")));
  check("times read from a 10-minute clock", italian.slice(2).every((r) => r[2] === "5.0 s"));
  if (shots) await page.screenshot({ path: path.join(shots, "game.png"), fullPage: true });

  // ---- opened from the ban tracker's link ---------------------------------------------------
  const target = CURRENT_GAMES[0];
  const deep = await context.newPage();
  await deep.goto(ext(`ui/game.html?${new URLSearchParams({ user: "tester", game: target.url, end: String(target.end_time) })}`));
  check("a linked game opens directly", await until(async () => (await deep.textContent("#whiteName").catch(() => "")) === "CheatA (1250)", 8000));
  check("…and is marked in the list", (await deep.$$eval("#games button[aria-current='true'] .opp", (els) => els.map((e) => e.textContent))).join() === "vs CheatA (1250)");
  check("…with its saved analysis", await until(async () => /^Analysed all 21 positions/.test(await deep.textContent("#progressText")), 3000));
  await deep.close();

  // ---- the popup opens this page ----------------------------------------------------------------
  const popup = await context.newPage();
  await popup.goto(ext("popup/popup.html"));
  await popup.fill("#user", "tester");
  const [opened] = await Promise.all([context.waitForEvent("page"), popup.click("#analyse")]);
  check("popup opens the analysis page", opened.url().startsWith(ext("ui/game.html?user=tester")), opened.url());
  await opened.close();
  await popup.close().catch(() => {});
  await page.close();
}
