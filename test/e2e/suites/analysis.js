// Game analysis: listing finished games, running Stockfish, saved results, the
// killswitch stopping the engine mid-analysis, and the comparison with each rating.

import { CURRENT_GAMES } from "../mock-api.js";

export default async function analysis({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  // Cell texts; for the move cell, just the move (without its tags).
  const rows = () => page.$$eval("#moves tbody tr", (trs) => trs.map((tr) => [...tr.cells].map((c, i) => (i === 1 ? c.firstChild.textContent : c.textContent).trim())));
  const tags = () => page.$$eval("#moves tbody tr", (trs) => trs.map((tr) => [...tr.querySelectorAll(".tag")].map((t) => t.textContent).join(",")));
  const level = (id) => page.textContent(`#${id} .level`);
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
  check("four moves waiting", await until(async () => (await rows()).length === 4, 3000) && (await done()) === 0);
  check("the opening is named", await until(async () => /Barnes Opening: Fool's Mate/.test(await page.textContent("#opening")), 3000), await page.textContent("#opening"));
  check("all four moves are book", (await tags()).every((t) => t === "book") && (await page.$$("#moves tbody tr.book")).length === 4, JSON.stringify(await tags()));
  check("before analysis: no verdict yet", (await level("verdictW")) === "Not finished" && /Finish the analysis/.test(await page.textContent("#verdictB")));
  await page.click("#go");
  check("analysis finishes", await until(async () => /^Analysed all 5 positions/.test(await progress()), 30000), await progress());
  const fool = await rows();
  check("time per move from the clocks", fool.map((r) => r[2]).join(",") === "0.0 s,0.0 s,9.0 s,5.5 s", JSON.stringify(fool.map((r) => r[2])));
  check("2. g4 walks into mate: big loss, marked", fool[2][1] === "g4" && Number(fool[2][6]) >= 500 &&
    (await page.$eval("#moves tbody tr:nth-child(3) td:nth-child(7)", (td) => td.classList.contains("bad"))), JSON.stringify(fool[2]));
  check("2… Qh4# is the engine's move, rank 1, no loss", fool[3][4] === "Qh4#" && fool[3][5] === "1" && fool[3][6] === "0", JSON.stringify(fool[3]));
  check("the final position reads Checkmate", fool[3][3] === "Checkmate");
  check("the engine is switched off when done", await until(async () => !(await engineOn()), 2000));
  check("all book: too few telling moves for either player",
    (await level("verdictW")) === "Too few telling moves" && (await level("verdictB")) === "Too few telling moves" &&
    /Only 0 telling moves/.test(await page.textContent("#verdictW")), await page.textContent("#verdictW"));
  check("the how-to-read note points to chess.com's Report option", /Report option/.test(await page.textContent("#howto")));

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
  check("the 20-move game is loaded", await until(async () => (await rows()).length === 20, 3000));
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
  check("partial results aren't compared with the rating", (await level("verdictW")) === "Not finished");
  await live.close();
  check("game over: engine back on", await until(engineOn, 4000));
  check("analysis completes", await until(async () => /^Analysed all 21 positions/.test(await progress()), 300000, 500), await progress());
  const italian = await rows();
  check("every move has a loss figure", italian.every((r) => r[6] !== ""), JSON.stringify(italian.filter((r) => r[6] === "")));
  check("times read from a 10-minute clock", italian.slice(2).every((r) => r[2] === "5.0 s"));
  check("the Italian's book ends after 17 half-moves", (await page.$$("#moves tbody tr.book")).length === 17 && /Giuoco Pianissimo/.test(await page.textContent("#opening")));

  // ---- a player against a bot: compared with the rating ----------------------------------------
  await page.goto(ext("ui/game.html?user=student"));
  check("the bot games are listed", await until(async () => (await page.$$("#games li")).length === 2, 8000));
  await page.click("#games li:nth-child(1) button");
  check("bot game: Réti opening, 4 book moves", await until(async () => /Réti Opening/.test(await page.textContent("#opening")), 3000) &&
    (await page.$$("#moves tbody tr.book")).length === 4);
  await page.click("#go");
  check("bot game analysed", await until(async () => /^Analysed all \d+ positions/.test(await progress()), 900000, 1000), await progress());
  const white = await level("verdictW");
  const black = await level("verdictB");
  check("both players get a level", ![white, black].some((l) => /Too few|Not finished/.test(l)), `${white} / ${black}`);
  check("the bot's numbers stand out for 1180", /unusual/i.test(black), black);
  const signalRows = await page.$$eval("#verdictB .signals tbody tr", (trs) => trs.map((tr) => tr.cells[0].textContent));
  check("the bot's card compares loss and top moves", signalRows[0] === "Average loss" && signalRows[1] === "Engine's top move", JSON.stringify(signalRows));
  check("the comparison is against the 1180 rating", /Typical at 1180/.test(await page.textContent("#verdictB .signals thead")));
  check("first analysis: baseline is the starting estimate", /rough starting estimates/.test(await page.textContent("#verdictB .foot")));
  // 14. fxe3 was the only good move (a big gap to the second best), but it takes back a
  // piece, so it isn't counted or tagged as a hard only-move.
  const botRows = await rows();
  const botTags = await tags();
  const recapture = botRows.findIndex((r) => r[0] === "14." && r[1] === "fxe3");
  check("an obvious recapture isn't tagged as an only move", recapture >= 0 && Number(botRows[recapture][7]) >= 200 && botTags[recapture] === "",
    JSON.stringify([botRows[recapture], botTags[recapture]]));
  const learned = await page.evaluate(async () => Object.values(((await chrome.storage.local.get("baseline")).baseline || {}).samples || {}).map((x) => x.u).sort().join());
  check("both players are learned into this computer's baseline", learned === "botf,student", learned);
  console.log(`      (bot game: Student ${white}, BotF ${black})`);
  if (shots) await page.screenshot({ path: path.join(shots, "game.png"), fullPage: true });

  // A closed account drops out of the baseline.
  await page.evaluate(() => chrome.storage.local.set({ statusCache: { botf: { s: "fair_play", t: Date.now() } } }));
  await page.reload();
  await until(async () => (await page.$$("#games li")).length === 2, 8000);
  await page.click("#games li:nth-child(1) button");
  await until(async () => /^Analysed all/.test(await progress()), 3000);
  const kept = await page.evaluate(async () => {
    const { loadSamples } = await import("../api/baseline-store.js");
    return Object.values(await loadSamples()).map((x) => x.u).join();
  });
  check("a closed account's games are dropped from the baseline", kept === "student", kept);
  await page.evaluate(() => chrome.storage.local.remove("statusCache"));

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
