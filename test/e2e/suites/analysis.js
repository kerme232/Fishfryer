// Game analysis: listing finished games, running Stockfish, saved results, the
// killswitch stopping the engine mid-analysis (and hiding the page), and the comparison
// with each rating. Also the house style: square corners, mono numbers, readable greys.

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
  const savedUser = () => page.evaluate(async () => (await chrome.storage.sync.get({ username: "" })).username);
  // How many positions of a game are saved at a depth (api/cache.js), read in the page.
  const storedPositions = (json, depth) => page.evaluate(async ([json, depth]) => {
    const { getAnalysis, analysisKey } = await import(chrome.runtime.getURL("api/cache.js"));
    const { ENGINE_ID } = await import(chrome.runtime.getURL("engine/uci.js"));
    const { parseGame } = await import(chrome.runtime.getURL("forensics/pgn.js"));
    const row = await getAnalysis(analysisKey(parseGame(json).id, ENGINE_ID, depth));
    return row ? row.positions.filter(Boolean).length : 0;
  }, [json, depth]);
  const userBefore = await (async () => {
    await page.goto(ext("ui/game.html"));
    return savedUser();
  })();

  await page.goto(ext("ui/game.html?user=tester"));
  check("lists the player's finished games", await until(async () => (await page.$$("#games li")).length === 3, 8000));
  const opps = await page.$$eval("#games .opp", (els) => els.map((e) => e.textContent));
  check("newest first", /^GoodC/.test(opps[0]) && /^CheatA/.test(opps[2]), JSON.stringify(opps));
  check("no engine before anything is asked", !(await engineOn()));
  check("a username from a link isn't saved as yours", (await savedUser()) === userBefore, `${userBefore} -> ${await savedUser()}`);

  // ---- Fool's mate, quick depth -----------------------------------------------------------
  await page.click("#games li:nth-child(2) button");
  await page.selectOption("#depth", "quick");
  check("header shows both players", (await page.textContent("#whiteName")) === "Tester 1200" && (await page.textContent("#blackName")) === "NewE 1250",
    `${await page.textContent("#whiteName")} / ${await page.textContent("#blackName")}`);
  check("four moves waiting", await until(async () => (await rows()).length === 4, 3000) && (await done()) === 0);
  check("the opening is named", await until(async () => /Barnes Opening: Fool's Mate/.test(await page.textContent("#opening")), 3000), await page.textContent("#opening"));
  check("all four moves are book: not counted, and why", (await rows()).every((r) => r[8] === "no: book") && (await tags()).every((t) => t === "") &&
    (await page.$$("#moves tbody tr.book")).length === 4, JSON.stringify((await rows()).map((r) => r[8])));
  check("before analysis: pending, not a level", /^Pending\s*not analysed yet$/.test(await level("verdictW")) &&
    /Compared with the rating once all 5 positions are analysed/.test(await page.textContent("#verdictB")), await level("verdictW"));
  await houseStyle(page, check, "before analysis");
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
  // A live game while nothing runs: the page hides, and says nothing is running.
  const idleLive = await context.newPage();
  await idleLive.goto("https://www.chess.com/game/live/111");
  await page.bringToFront();
  check("live game, nothing running: the page hides behind the lock box", await until(() => page.evaluate(() => document.getElementById("app").hidden && !document.getElementById("lock").hidden), 4000) &&
    /^Nothing is running/.test(await page.textContent("#lockMore")), await page.textContent("#lockMore"));
  await idleLive.close();
  check("…and comes back when it's over", await until(() => page.evaluate(() => !document.getElementById("app").hidden), 6000));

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

  // ---- the analysis at another depth shows at once; a deeper run takes a click ------------
  await page.selectOption("#depth", "standard");
  check("another depth: the depth-16 analysis stays on screen, with a note", await until(async () => /^Analysed all 5 positions at depth 16\. Standard \(18\): not analysed yet/.test(await progress()), 3000) &&
    (await rows()).every((r) => r[6] !== "") && /^Too few/.test(await level("verdictW")) && (await page.textContent("#go")) === "Analyse" && (await page.isVisible("#go")), await progress());
  await sleep(600);
  check("…and no engine starts by itself", !(await engineOn()));

  // ---- a live game mid-analysis switches the engine off -----------------------------------
  await page.click("#games li:nth-child(3) button"); // the Italian game, 21 positions
  check("the 20-move game is loaded", await until(async () => (await rows()).length === 20, 3000));
  await page.click("#go");
  await until(async () => (await done()) >= 3, 20000);
  // Saved after every position, not every eighth: a reload loses at most one.
  const shownNow = await done();
  const storedNow = await storedPositions(CURRENT_GAMES[0], 18);
  check("each analysed position is saved at once", storedNow >= shownNow, `${shownNow} rows shown, ${storedNow} positions saved`);
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  await page.bringToFront();
  check("live game: engine off within 1.5 s", await until(async () => !(await engineOn()), 1500));
  const frozenAt = await done();
  await sleep(2500);
  check("no positions analysed while locked", (await done()) === frozenAt, `${frozenAt} -> ${await done()}`);
  check("progress says paused", /^Paused at position/.test(await progress()), await progress());
  check("the page hides behind the lock box", await page.evaluate(() => !document.getElementById("lock").hidden && document.getElementById("app").hidden));
  const box = await page.$eval("#lock .lockbox", (e) => ({ edge: getComputedStyle(e).borderLeftColor, head: getComputedStyle(e.querySelector(".lockhead")).color }));
  check("…amber, not red", box.edge === "rgb(251, 179, 21)" && box.head === "rgb(251, 179, 21)", JSON.stringify(box));
  check("…saying the analysis carries on once the game is over", /stopped at position \d+ of 21 and carries on by itself once the game is over/.test(await page.textContent("#lockMore")), await page.textContent("#lockMore"));
  check("partial results aren't compared with the rating", /^Pending\s*\d+ of 21 positions analysed$/.test(await level("verdictW")), await level("verdictW"));
  await live.close();
  check("game over: engine back on", await until(engineOn, 4000));
  // Picking another game stops the analysis and says so; Continue finishes it later.
  await until(async () => (await done()) >= frozenAt + 1, 60000);
  await page.click("#games li:nth-child(1) button");
  check("another game picked mid-analysis: the engine stops", await until(async () => !(await engineOn()), 1500));
  check("…and the status line says so", /^Stopped analysing CheatA vs Tester at position \d+ of 21: pick it again and press Continue to finish it\.$/.test(await page.textContent("#pickStatus")),
    await page.textContent("#pickStatus"));
  await page.click("#games li:nth-child(3) button");
  check("back on the stopped game: Continue, in the text and on the button", await until(async () => /^\d+ of 21 positions analysed at depth 18\. Press Continue to finish\.$/.test(await progress()), 3000) &&
    (await page.textContent("#go")) === "Continue", `${await progress()} | ${await page.textContent("#go")}`);
  await page.click("#go");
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
  check("both players get a level", ![white, black].some((l) => /Too few|Pending/.test(l)), `${white} / ${black}`);
  check("the bot's numbers stand out for 1180", /unusual/i.test(black), black);
  check("the level is the Theater's tag plus plain words", /^(Very u|U)nusual for this rating$/.test(black) &&
    /^(Very u|U)nusual$/.test(await page.textContent("#verdictB .level .tag")), black);
  const signalRows = await page.$$eval("#verdictB .signals tbody tr", (trs) => trs.map((tr) => tr.cells[0].querySelector(".lbl").textContent));
  check("the bot's card compares loss and top moves", signalRows[0] === "Average loss" && signalRows[1] === "Engine's top move", JSON.stringify(signalRows));
  const codes = await page.$$eval("#verdictB .signals tbody tr", (trs) => trs.map((tr) => [tr.cells[0].querySelector(".code").textContent, tr.cells[0].title]));
  check("…each code next to plain words, explained in a tooltip", codes[0][0] === "CPL" && codes[1][0] === "TOP-1" && codes.every(([c, t]) => c && t.length > 40), JSON.stringify(codes.map((c) => c[0])));
  check("the comparison is against the 1180 rating", /Typical at 1180/.test(await page.textContent("#verdictB .signals thead")));
  const typ = await page.$$eval("#verdictB .signals tbody tr:not(.extra) td.typ", (tds) => tds.map((td) => td.textContent));
  check("typical values read “typ 81 ± 17”, the unit on the value", typ.length >= 2 && /^typ \d+ ± \d+$/.test(typ[0]) && /^typ \d+% ± \d+$/.test(typ[1]), JSON.stringify(typ));
  // The newer statistics, as in the Theater: the combined z with how rare it is, top-3,
  // turning points and move-time variety (own numbers; typical only where it's measured).
  const sum = await page.textContent("#verdictB .vsum");
  check("the combined score, and how many ordinary players score that high", /^Combined score [+−]\d+\.\d SD: (about |under )?(1 in [\d,]+|more than half)/.test(sum), sum);
  const extras = await page.$$eval("#verdictB .signals tbody tr", (trs) => trs.map((tr) => [tr.className, tr.cells[1].textContent, tr.cells[2].textContent]));
  const extra = (id) => extras.find(([c]) => c.split(" ").includes(`sig-${id}`));
  check("top-3 share shown", !!extra("top3") && /^\d+%$/.test(extra("top3")[1]), JSON.stringify(extras));
  check("turning points found, of those faced", !!extra("turning") && /^(\d+ of \d+|none faced)$/.test(extra("turning")[1]), JSON.stringify(extra("turning")));
  check("move-time variety in bits", !!extra("clock") && /^-?\d+\.\d\d bits$/.test(extra("clock")[1]), JSON.stringify(extra("clock")));
  check("nothing made up: no typical value where none is measured", extras.every(([c, , t]) => !/extra/.test(c) || t === "" || /^typ /.test(t)), JSON.stringify(extras));
  check("the sample size is on the card", /\d+ telling moves/i.test(await page.textContent("#verdictB .headline")) || /Moves \d+–\d+/.test(await page.textContent("#verdictB .headline")),
    await page.textContent("#verdictB .headline"));
  check("no “Not finished” anywhere", !/Not finished/.test(await page.textContent("body")));
  const foot = await page.textContent("#basis");
  check("the typical values are the measured ones", /^Typical values measured on [\d,]+ \w+ games of randomly chosen chess\.com players/.test(foot), foot);
  // 14. fxe3 was the only good move (a big gap to the second best), but it takes back a
  // piece, so it isn't counted or tagged as a hard only-move.
  const botRows = await rows();
  const botTags = await tags();
  const recapture = botRows.findIndex((r) => r[0] === "14." && r[1] === "fxe3");
  check("an obvious recapture isn't tagged as an only move", recapture >= 0 && Number(botRows[recapture][7]) >= 200 && botTags[recapture] === "",
    JSON.stringify([botRows[recapture], botTags[recapture]]));
  const stored = await page.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).join());
  check("nothing is stored to adjust the typical values", !/baseline/.test(stored), stored);
  check("both players' titles are looked up on chess.com, as in the Theater", await until(() => page.evaluate(async () => {
    const { statusCache } = await chrome.storage.local.get("statusCache");
    return !!statusCache && "student" in statusCache && "botf" in statusCache;
  }), 5000));
  check("the link's username still isn't saved", (await savedUser()) === userBefore, `${userBefore} -> ${await savedUser()}`);
  await houseStyle(page, check, "analysed game");
  console.log(`      (bot game: Student ${white}, BotF ${black})`);
  if (shots) await page.screenshot({ path: path.join(shots, "game.png"), fullPage: true });

  // ---- opened from the ban tracker's link ---------------------------------------------------
  const target = CURRENT_GAMES[0];
  const deep = await context.newPage();
  await deep.goto(ext(`ui/game.html?${new URLSearchParams({ user: "tester", game: target.url, end: String(target.end_time) })}`));
  check("a linked game opens directly", await until(async () => (await deep.textContent("#whiteName").catch(() => "")) === "CheatA 1250", 8000));
  check("…and is marked in the list", (await deep.$$eval("#games button[aria-current='true'] .opp", (els) => els.map((e) => e.textContent))).join() === "CheatA 1250");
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

// The house style (ui/house.css), as the Theater and popup suites check theirs: square corners,
// no shadows or gradients, numbers in JetBrains Mono with tabular figures, no grey too faint to
// read, the 250px side pane, nothing wider than the window, and no export or share controls.
async function houseStyle(page, check, when) {
  const look = await page.evaluate(async () => {
    await document.fonts.ready;
    const bad = [];
    const faint = [];
    const unreadable = ["rgb(82, 82, 91)", "rgb(113, 113, 122)", "rgb(63, 63, 70)", "rgb(39, 39, 42)"]; // #52525b, the old #71717a, --edge, --rule
    for (const e of document.querySelectorAll("*")) {
      const cs = getComputedStyle(e);
      const name = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${e.className && typeof e.className === "string" ? `.${e.className.split(" ")[0]}` : ""}`;
      const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map(parseFloat);
      if (radii.some((r) => r > 2)) bad.push(`${name} radius ${radii.join("/")}`);
      if (cs.boxShadow !== "none") bad.push(`${name} shadow`);
      if (/gradient/.test(cs.backgroundImage)) bad.push(`${name} gradient`);
      const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (text && e.getClientRects().length && unreadable.includes(cs.color)) faint.push(`${name} ${cs.color}`);
    }
    const sel = ["#progressText", "#progressCount", "#engineState", "#meta", "#games .tc", "#games .rt", "#moves td.t", "#moves td.num"];
    const mono = sel.filter((s) => {
      const node = document.querySelector(s);
      if (!node) return true;
      const cs = getComputedStyle(node);
      return !(cs.fontFamily.includes("JetBrains Mono") && cs.fontVariantNumeric.includes("tabular-nums"));
    });
    const sheets = [...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.getAttribute("href"));
    const controls = [...document.querySelectorAll("button, a")].map((e) => e.textContent.trim()).filter((t) => /export|download|copy|share|post|report to/i.test(t));
    return {
      bad, faint, mono, sheets, controls,
      font: [...document.fonts].some((f) => f.family.replace(/"/g, "") === "JetBrains Mono" && f.status === "loaded"),
      faintToken: getComputedStyle(document.documentElement).getPropertyValue("--faint").trim(),
      side: Math.round(document.querySelector(".side").getBoundingClientRect().width),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  const at = when ? ` (${when})` : "";
  check(`game page: no corner over 2px, no shadows, no gradients${at}`, look.bad.length === 0, look.bad.slice(0, 5).join("; "));
  check(`game page: numbers in JetBrains Mono with tabular figures${at}`, look.font && look.mono.length === 0, JSON.stringify(look.mono));
  check(`game page: no text in a grey too faint to read; --faint is #8a8a93${at}`, look.faint.length === 0 && look.faintToken === "#8a8a93", `${look.faintToken} ${look.faint.slice(0, 5).join("; ")}`);
  check(`game page: the house style only (no old theme)${at}`, look.sheets.join() === "tokens.css,house.css,game.css", look.sheets.join());
  check(`game page: 250px side pane, nothing wider than the window${at}`, look.side === 250 && look.overflow <= 0, JSON.stringify({ side: look.side, overflow: look.overflow }));
  check(`game page: no export, copy or share controls${at}`, look.controls.length === 0, JSON.stringify(look.controls));
}
