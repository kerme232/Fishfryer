// The Replay Theater: a synthetic analysed game with known key moments is put in the cache,
// then replayed: stepping, scrubbing, playback that slows down at each key moment (briefly,
// and in real time), the HUD, moving on to the next game, and the killswitch stopping it.

import { syntheticGame, MOMENT_PLIES } from "../synthetic.js";

export default async function theater({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  await page.goto(ext("ui/theater.html"));
  await until(() => page.evaluate(() => !document.getElementById("content").hidden), 5000);
  const record = syntheticGame();
  await page.evaluate(async (rec) => {
    const { putAnalysis } = await import(chrome.runtime.getURL("api/cache.js"));
    await putAnalysis(rec);
  }, record);

  const ply = () => page.$eval("#scrub", (s) => Number(s.value));
  const banner = () => page.textContent("#banner");
  const pieces = () => page.$$eval("#board img", (els) => els.length);

  await page.goto(ext("ui/theater.html?user=Mover"));
  check("theater: the game loads", await until(async () => (await page.$$("#playlist li")).length === 1, 8000));
  check("starting position: 64 squares, 32 pieces", (await page.$$("#board .sq")).length === 64 && (await pieces()) === 32);
  check("White at the bottom for White's games", (await page.$eval("#board .sq:last-child", (e) => e.dataset.sq)) === "h1");
  check("a1 and h8 are dark, h1 and a8 light", (await page.$$eval("#board .sq", (els) => ["a1", "h8", "h1", "a8"].map((sq) => els.find((e) => e.dataset.sq === sq).classList[1]).join())) === "dark,dark,light,light");
  check("three key moments on the timeline", (await page.$$("#ticks button")).length === 3 && /3 key moments/.test(await page.textContent("#momentCount")));
  check("no arrows or drawings on the board", (await page.$$("#board svg, #board line, #board canvas")).length === 0);

  // Stepping.
  await page.click("#nextMove");
  check("next move: 1. f4 is shown", (await ply()) === 1 && /1\. f4/.test(await page.textContent("#moveInfo")));
  check("…with its squares marked", (await page.$$eval("#board .sq.last", (els) => els.map((e) => e.dataset.sq).sort().join())) === "f2,f4");
  check("…and the engine's view as text", /Engine's best/.test(await page.textContent("#moveInfo")));
  await page.keyboard.press("ArrowRight");
  check("arrow key steps too", (await ply()) === 2);

  // Jumping to a key moment.
  await page.click("#ticks button:nth-child(2)");
  check("a tick jumps to its moment", (await ply()) === MOMENT_PLIES.onlyFound, String(await ply()));
  check("the note explains it", /Only move found/.test(await banner()) && /found Nh3 in 4\.0 s/.test(await banner()), await banner());
  check("the board is marked during a key moment", await page.$eval("#boardwrap", (e) => e.classList.contains("moment")));
  const soFar = await page.textContent("#soFar");
  check("running numbers so far", /Telling moves/.test(soFar) && /typical/.test(soFar), soFar);
  if (shots) {
    await page.setViewportSize({ width: 1440, height: 1000 }); // the three-column layout
    await page.click("#ticks button:nth-child(2)"); // redraw at the new width
    await page.screenshot({ path: path.join(shots, "theater.png"), fullPage: true });
    await page.setViewportSize({ width: 980, height: 900 });
  }

  // Playback, pausing briefly at each moment.
  await page.selectOption("#pace", "fast");
  await page.selectOption("#momentMode", "brief");
  await page.focus("#play");
  await page.keyboard.press("Home");
  check("Home goes back to the start", (await ply()) === 0);
  const seen = [];
  let thinkingSeen = false;
  await page.click("#play");
  const end = Date.now() + 45000;
  while (Date.now() < end) {
    const b = await banner();
    for (const t of ["Long think", "Only move found", "Only move missed"]) if (b.includes(t) && !seen.includes(t)) seen.push(t);
    if (await page.$("#stripBottom .clock.thinking")) thinkingSeen = true;
    if (/End of the playlist/.test(b)) break;
    await sleep(100);
  }
  check("playback stops at each moment, in order", seen.join(" > ") === "Long think > Only move found > Only move missed", seen.join(" > "));
  check("the mover's clock runs during a key think", thinkingSeen);
  check("playback ends at the end of the playlist", /End of the playlist/.test(await banner()) && (await ply()) === 30 && (await page.textContent("#play")) === "Play");

  // Real time: the 4-second only-move takes about 4 seconds.
  await page.selectOption("#momentMode", "real");
  await page.click("#ticks button:nth-child(2)");
  await page.focus("#play");
  await page.keyboard.press("ArrowLeft");
  const t0 = Date.now();
  await page.click("#play");
  await until(async () => (await ply()) === MOMENT_PLIES.onlyFound, 10000, 50);
  const took = Date.now() - t0;
  await page.click("#play"); // pause
  check("real time: the think takes as long as it did (4 s)", took >= 3700 && took < 6500, `${took} ms`);

  // The killswitch stops playback and hides the page.
  await page.selectOption("#momentMode", "none");
  await page.focus("#play");
  await page.keyboard.press("Home");
  await page.click("#play");
  await until(async () => (await ply()) >= 2, 5000);
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/333");
  await page.bringToFront();
  check("live game: the theater hides", await until(() => page.evaluate(() => document.getElementById("content").hidden), 4000));
  const frozen = await ply();
  await sleep(1500);
  check("…and playback stops", (await ply()) === frozen, `${frozen} -> ${await ply()}`);
  await live.close();
  check("game over: it comes back, still paused", await until(() => page.evaluate(() => !document.getElementById("content").hidden), 6000) &&
    (await page.textContent("#play")) === "Play" && (await ply()) === frozen);

  // A player with two games: playback moves on to the next one.
  await page.goto(ext("ui/theater.html?user=BotF"));
  check("BotF: both games in the playlist", await until(async () => (await page.$$("#playlist li")).length === 2, 8000));
  check("Black at the bottom for Black's games", (await page.$eval("#board .sq:last-child", (e) => e.dataset.sq)) === "a8");
  check("…and the square in its bottom-right corner is light", (await page.$eval("#board .sq:last-child", (e) => e.classList.contains("light"))));
  await page.focus("#play");
  await page.keyboard.press("End");
  await page.click("#play");
  check("at the end of a game, the next one starts", await until(() => page.$eval("#playlist li:nth-child(2) button", (b) => b.getAttribute("aria-current") === "true"), 6000));
  await page.click("#play");

  // Ways in.
  await page.goto(ext("ui/player.html?user=BotF"));
  await until(async () => (await page.$$("#games tbody tr")).length === 2, 8000);
  check("the overview links to the theater", (await page.getAttribute("#replayAll", "href")) === "theater.html?user=BotF" &&
    /^theater\.html\?user=BotF&game=/.test(await page.getAttribute("#detailMeta a.replay", "href")));
  const popup = await context.newPage();
  await popup.goto(ext("popup/popup.html"));
  const [opened] = await Promise.all([context.waitForEvent("page"), popup.click("#theater")]);
  check("popup opens the theater", opened.url() === ext("ui/theater.html"), opened.url());
  await opened.close();
  await popup.close().catch(() => {});
  await page.close();
}
