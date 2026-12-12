// The player overview. We analyse a second bot game, then BotF's overview should pool both,
// draw the charts and point to chess.com's own Report option. It hides during live games.

import { houseStyle } from "../house-style.js";

export default async function player({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  const progress = () => page.textContent("#progressText");

  // ---- analyse the second bot game (quick depth) ------------------------------------------------
  // Typed in, so "student" is saved as your username (a name that comes in a link never is).
  await page.goto(ext("ui/game.html"));
  await page.fill("#user", "student");
  await page.click("#pick button[type=submit]");
  await until(async () => (await page.$$("#games li")).length === 2, 8000);
  await page.click("#games li:nth-child(2) button");
  await page.selectOption("#depth", "quick");
  await until(async () => /positions to analyse/.test(await progress()), 5000);
  await page.click("#go");
  check("second bot game analysed", await until(async () => /^Analysed all \d+ positions/.test(await progress()), 600000, 1000), await progress());

  // ---- from the bot's card to its overview ----------------------------------------------------
  const href = await page.getAttribute("#verdictB a.overview", "href");
  check("the bot's card links to its overview", /^player\.html\?user=BotF&game=/.test(href || ""), href);
  await page.click("#verdictB a.overview");
  await page.waitForURL(/player\.html/);
  const rows = () => page.$$("#games tbody tr");
  check("both of BotF's games are listed", await until(async () => (await rows()).length === 2, 8000));
  check("the linked game is the one shown", await page.$eval("#games tbody tr:nth-child(2)", (tr) => tr.getAttribute("aria-current") === "true"));
  const summary = await page.textContent("#summary");
  check("pooled over both games of the one time control", /Across 2 analysed rapid games/.test(summary) && /Games compared\s*1 of 2/.test(summary), summary.slice(0, 160));
  check("…one time control, so no time-control tabs", await page.$eval("#classes", (n) => n.hidden));
  const typical = await page.$$eval("#summary .signals td.typ", (tds) => tds.map((t) => t.textContent));
  check("…the Typical column doesn't repeat “typ”", typical.length > 0 && typical.every((t) => !/^typ\b/.test(t)), JSON.stringify(typical));
  check("…and unusual for the rating", /^(Very u|U)nusual for this rating$/.test(await page.textContent("#summary .level")), await page.textContent("#summary .level"));
  const pooledZ = (summary.match(/Combined score ([+−-]\d+\.\d) SD/) || [])[1];
  check("…with the fryer thermometer at the pooled score", !!pooledZ && (await page.textContent("#summary .fryer .pin").catch(() => "")) === pooledZ, pooledZ);
  // Each game gets its own level. The short second game has under 8 telling moves once moves
  // 1-12 are left out, so it gets none. That's why we pool games.
  const levels = await page.$$eval("#games tbody .level", (els) => els.map((e) => e.textContent));
  check("each game has its own level; the short game has too few telling moves", levels.length === 2 && /unusual for this rating$/i.test(levels[0]) && levels[1] === "Too few telling moves", JSON.stringify(levels));
  await houseStyle(page, check, {
    name: "player overview", sheets: "tokens.css,house.css,player.css", side: 250,
    mono: ["#games .pickgame", "#games td.num", "#games .rt", "#gamesMeta", "#lockTag"],
  });
  check("the account's status is shown", await until(async () => /lists this account as open/.test(await page.textContent("#account")), 5000), await page.textContent("#account"));

  // ---- the charts ---------------------------------------------------------------------------------
  const lossMarks = () => page.$$eval("#lossChart .mark", (els) => els.length);
  const tableRows = () => page.$$eval("#lossTable tbody tr", (trs) => trs.length);
  const refs = () => page.$$eval("#lossChart text.ref", (els) => els.map((e) => e.textContent).join(" | "));
  check("one column per move by BotF (25)", await until(async () => (await lossMarks()) === 25, 3000) && (await tableRows()) === 25, `${await lossMarks()} / ${await tableRows()}`);
  check("a game without a level draws no reference lines", (await refs()) === "", await refs());
  const why = await page.$$eval("#lossTable tbody tr td:nth-child(5)", (tds) => tds.map((t) => t.textContent));
  check("moves 1–12 are listed as not counted", why.slice(0, 12).every((t) => t === "no: opening (moves 1–12)" || t === "no: book move"), JSON.stringify(why.slice(0, 13)));

  const before = await page.textContent("#detailTitle");
  await page.click("#games tbody tr:nth-child(1)");
  check("picking another game redraws the detail", (await page.textContent("#detailTitle")) !== before && /game=/.test(page.url()));
  check("…with one column per move (35)", await until(async () => (await lossMarks()) === 35, 3000), String(await lossMarks()));
  check("reference lines: typical and this game", /Typical at 1180/.test(await refs()) && /This game/.test(await refs()), await refs());
  check("time chart: four kinds of move, with dots", (await page.$$eval("#timeChart text.row-label", (els) => els.length)) === 4 && (await page.$$eval("#timeChart circle.mark", (els) => els.length)) > 5);

  await page.focus("#lossChart svg");
  await page.keyboard.press("ArrowRight");
  const tip = await page.$eval("#lossChart .chart-tip", (t) => (t.hidden ? "" : t.textContent));
  check("arrow keys show a move's numbers", /cp lost/.test(tip), tip);
  await page.locator("#timeChart svg").scrollIntoViewIfNeeded();
  const box = await page.$eval("#timeChart circle.mark", (c) => { const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x + 6, box.y + 3); // near, not on, the dot
  check("hovering near a dot shows its time", await until(async () => /\d s/.test(await page.$eval("#timeChart .chart-tip", (t) => (t.hidden ? "" : t.textContent))), 1500));

  // ---- what next: chess.com's own Report option, nothing to export ---------------------------------
  const next = await page.textContent("#next");
  check("points to the Report option on chess.com", /Report option/.test(next) && (await page.getAttribute("#next a.button", "href")) === "https://www.chess.com/member/BotF");
  const exports = await page.$$eval("button, a", (els) => els.filter((e) => /export|download|copy|share|post/i.test(e.textContent)).map((e) => e.textContent));
  check("no export, copy or share controls", exports.length === 0, JSON.stringify(exports));
  if (shots) await page.screenshot({ path: path.join(shots, "player.png"), fullPage: true });

  // ---- other players ---------------------------------------------------------------------------------
  await page.goto(ext("ui/player.html?user=student"));
  check("your own games: no report advice", await until(async () => /These are your own games/.test(await page.textContent("#next")), 5000));
  await page.goto(ext("ui/player.html?user=CheatA"));
  check("a fair-play closure is shown", await until(async () => /closed this account for fair-play violations/.test(await page.textContent("#account")), 5000));
  check("…and there's nothing left to report", /Already dealt with/.test(await page.textContent("#next")));
  check("…a game with too few telling moves has no level", (await page.textContent("#summary .level")) === "Too few telling moves");
  check("…and no thermometer", !(await page.$("#summary .fryer")));
  await page.goto(ext("ui/player.html?user=nobody"));
  check("a player with no analysed games says so", await until(async () => /No fully analysed games for “nobody”/.test(await page.textContent("#status")), 5000));
  await page.goto(ext("ui/player.html"));
  const listed = await (async () => {
    await until(async () => (await page.$$("#playerList li")).length >= 4, 5000);
    return page.$$eval("#playerList li", (lis) => lis.map((li) => li.textContent));
  })();
  check("the list shows everyone with analysed games", listed.some((t) => /^BotF2 games$/.test(t)) && listed.some((t) => /^Student2 games$/.test(t)), JSON.stringify(listed));

  // ---- the killswitch hides it --------------------------------------------------------------------------
  await page.goto(ext("ui/player.html?user=BotF"));
  await until(async () => (await rows()).length === 2, 8000);
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111"); // a game in progress (222 is a finished one)
  await page.bringToFront();
  check("live game: the overview is hidden", await until(async () => page.evaluate(() => document.getElementById("content").hidden && !document.getElementById("lock").hidden), 4000));
  const lockBox = await page.$eval("#lock .lockbox", (e) => ({ edge: getComputedStyle(e).borderLeftColor, head: getComputedStyle(e.querySelector(".lockhead")).color, why: e.querySelector("#lockText").textContent }));
  check("…behind the amber lock box, saying why", lockBox.edge === "rgb(251, 179, 21)" && lockBox.head === "rgb(251, 179, 21)" && /chess\.com tab/.test(lockBox.why), JSON.stringify(lockBox));
  await live.close();
  check("game over: it comes back", await until(async () => page.evaluate(() => !document.getElementById("content").hidden), 6000));

  // ---- the popup opens it ----------------------------------------------------------------------------------
  const popup = await context.newPage();
  await popup.goto(ext("popup/popup.html"));
  const [opened] = await Promise.all([context.waitForEvent("page"), popup.click("#player")]);
  check("popup opens the overview's player list", opened.url() === ext("ui/player.html"), opened.url());
  await opened.close();
  await popup.close().catch(() => {});
  await page.close();
}
