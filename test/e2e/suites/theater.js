// The Replay Theater. We put a made-up analysed game with known anomalies in the cache and
// replay it, checking the layout rules, the board, the three telemetry tracks (click and drag
// to scrub), the move table, the keyboard, playback slowing down at anomalies, the killswitch,
// moving on to the next game, and a scan of BotF's archive with the real engine.

import { syntheticGame, ANOMALY_PLIES } from "../synthetic.js";

export default async function theater({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ext("ui/theater.html"));
  await until(() => page.evaluate(() => !document.getElementById("app").hidden), 5000);
  await page.evaluate(async (rec) => {
    const { putAnalysis } = await import(chrome.runtime.getURL("api/cache.js"));
    await putAnalysis(rec);
  }, syntheticGame());

  const ply = async () => Number(((await page.textContent("#plyText")).match(/Ply (\d+)/) || [])[1]);
  const readout = () => page.textContent("#readout");
  const bottomSquare = () => page.$eval("#board .sq:last-child", (e) => e.dataset.sq);

  await page.goto(ext("ui/theater.html?user=Mover"));
  check("theater: the game loads", await until(async () => (await page.$$("#games .g")).length === 1 && (await page.$$("#pgn .mv[data-ply]")).length === 60, 8000));

  // ---- layout rules ----
  const layout = await page.evaluate(() => {
    const w = (sel) => Math.round(document.querySelector(sel).getBoundingClientRect().width);
    return {
      left: w(".pane.left"), right: w(".pane.right"),
      overflow: document.documentElement.scrollHeight - innerHeight,
      body: getComputedStyle(document.body).overflowY,
      app: Math.round(document.querySelector(".app").getBoundingClientRect().height), vh: innerHeight,
    };
  });
  check("three panes: 250 | flexible | 390", layout.left === 250 && layout.right === 390, JSON.stringify(layout));
  check("the page itself never scrolls", layout.overflow <= 0 && layout.app === layout.vh && layout.body === "hidden", JSON.stringify(layout));
  const offences = await page.evaluate(() => {
    const bad = [];
    for (const e of document.querySelectorAll("*")) {
      const cs = getComputedStyle(e);
      const name = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}`;
      const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map(parseFloat);
      if (radii.some((r) => r > 8) && !e.classList.contains("gb")) bad.push(`${name} radius ${radii.join("/")}`); // the move-grade discs are round
      if (cs.boxShadow !== "none") bad.push(`${name} shadow`);
      if (/gradient/.test(cs.backgroundImage)) bad.push(`${name} gradient`);
    }
    return bad;
  });
  check("no corner over 8px, no shadows, no gradients", offences.length === 0, offences.slice(0, 5).join("; "));
  const faint = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--faint").trim());
  check("labels in a grey that passes 4.5:1 (--faint #aea59c, shared with every screen)", faint === "#aea59c", faint);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const typewriter = [...document.querySelectorAll("*")].filter((e) => /mono/i.test(getComputedStyle(e).fontFamily)).map((e) => e.tagName + (e.id ? `#${e.id}` : ""));
    const sel = ["#plyText", ".pclock", ".mv", ".metrics dd", "#readout", ".g .tc"];
    const wrong = sel.filter((s) => {
      const cs = getComputedStyle(document.querySelector(s));
      return !cs.fontVariantNumeric.includes("tabular-nums");
    });
    return { typewriter: typewriter.slice(0, 5), wrong };
  });
  check("no monospaced font; numbers with even-width digits", !fonts.typewriter.length && !fonts.wrong.length, JSON.stringify(fonts));

  // ---- board and player bars ----
  check("starting position: 64 squares, 32 pieces", (await page.$$("#board .sq")).length === 64 && (await page.$$("#board img")).length === 32);
  check("White at the bottom for White's games", (await bottomSquare()) === "h1");
  check("a1 and h8 are dark, h1 and a8 light", (await page.$$eval("#board .sq", (els) => ["a1", "h8", "h1", "a8"].map((sq) => els.find((e) => e.dataset.sq === sq).classList[1]).join())) === "dark,dark,light,light");
  check("no arrows or drawings on the board", (await page.$$("#board svg, #board line, #board canvas, #board path")).length === 0);
  const bar = await page.textContent("#barBottom");
  check("player bar: name, rating and clock", /Mover/.test(bar) && /1300/.test(bar) && /5:00/.test(bar), bar);

  // ---- the three tracks ----
  const tracks = await page.evaluate(() => {
    const svg = document.querySelector("#tracks svg");
    const g = (id) => svg.querySelector(`g.track.${id}`);
    const center = (r) => Number(r.getAttribute("x")) + Number(r.getAttribute("width")) / 2;
    const onlyMarks = [...g("cpl").querySelectorAll('rect[y="3"]:not(.key)')].filter((r) => r.getAttribute("fill") === "#e76624").map(center);
    const freezeBars = [...g("clock").querySelectorAll("rect:not(.key)")].filter((r) => r.getAttribute("fill") === "#9d7cf0").map(center);
    return {
      tracks: [...svg.querySelectorAll("g.track")].map((t) => t.getAttribute("class").replace("track ", "")),
      evalArea: g("eval").querySelectorAll("path").length,
      onlyMarks,
      freezeBars,
      plateaus: g("clock").querySelectorAll("path:not(.key)").length,
      keys: [...svg.querySelectorAll("text.tkey")].map((t) => t.textContent),
    };
  });
  check("three tracks: eval, CPL, clock", tracks.tracks.join() === "eval,cpl,clock" && tracks.evalArea >= 2, JSON.stringify(tracks));
  check("each track's key sits beside it", tracks.keys.join() === "Mistake,Inaccuracy,Only,Shift,Freeze,3–8 s run", tracks.keys.join());
  check("CPL track marks the two only moves", tracks.onlyMarks.length === 2, JSON.stringify(tracks.onlyMarks));
  check("clock track marks the freeze and the 3–8 s runs (the freeze splits White's)", tracks.freezeBars.length === 1 && tracks.plateaus === 3, JSON.stringify(tracks));
  const [x13, x17] = tracks.onlyMarks;
  const [x9] = tracks.freezeBars;
  check("all tracks share one ply axis", Math.abs((x13 - x9) - (x17 - x13)) < 0.5, `${x9} ${x13} ${x17}`);

  // ---- stepping and anomaly jumps ----
  await page.click("#next");
  check("next move: 1. f4", (await ply()) === 1 && /1\. f4/.test(await readout()), await readout());
  check("…its squares marked", (await page.$$eval("#board .sq.last", (els) => els.map((e) => e.dataset.sq).sort().join())) === "f2,f4");
  check("…and the engine's view as text", /Eval/.test(await readout()) && /Best/.test(await readout()));
  await page.keyboard.press("ArrowRight");
  check("→ steps forward", (await ply()) === 2);
  await page.keyboard.press("ArrowLeft");
  check("← steps back", (await ply()) === 1);
  await page.keyboard.press("Shift+ArrowRight");
  check("⇧→ jumps to the next anomaly: the freeze", (await ply()) === ANOMALY_PLIES.freeze && /Freeze/.test(await readout()), `${await ply()} ${await readout()}`);
  await page.keyboard.press("Shift+ArrowRight");
  const r13 = await readout();
  check("…then the only move found", (await ply()) === ANOMALY_PLIES.onlyFound && /Only move found/.test(r13) && /Δ1→2 320/.test(r13) && /Time 4\.0s/.test(r13), r13);
  await page.keyboard.press("Shift+ArrowRight");
  check("…then the only move missed", (await ply()) === ANOMALY_PLIES.onlyMissed && /Only move missed/.test(await readout()));
  await page.keyboard.press("Shift+ArrowRight");
  check("…and stays at the last one", (await ply()) === ANOMALY_PLIES.onlyMissed);
  if (shots) { // the missed only move, with its grade on the board once the piece has landed
    await sleep(700);
    await page.screenshot({ path: path.join(shots, "theater-missed.png") });
  }
  await page.keyboard.press("Shift+ArrowLeft");
  check("⇧← jumps back", (await ply()) === ANOMALY_PLIES.onlyFound);

  // ---- move table ----
  const marks = await page.$$eval("#pgn .mv[data-ply]", (els) => els.filter((e) => /\bk-/.test(e.className)).map((e) => `${e.dataset.ply}:${e.className.match(/\bk-(\w+)/)[1]}`));
  check("move table: anomalies marked", marks.join() === `${ANOMALY_PLIES.freeze}:freeze,${ANOMALY_PLIES.onlyFound}:only,${ANOMALY_PLIES.onlyMissed}:only`, marks.join());
  const cell = await page.$eval(`#pgn .mv[data-ply="${ANOMALY_PLIES.onlyFound}"]`, (b) => ({ parts: [...b.children].map((c) => c.textContent), cur: b.classList.contains("cur") }));
  // A marked move shows its tint; the current move shows the brighter fill instead (below).
  const tint = await page.$eval("#pgn .mv.k-only:not(.cur)", (b) => getComputedStyle(b).backgroundColor);
  check("…in an orange tint", tint === "rgba(231, 102, 36, 0.3)", tint);
  check("each move shows SAN, CPL and time", cell.parts.length === 3 && cell.parts[1] === "0" && cell.parts[2] === "4.0s", JSON.stringify(cell.parts));
  check("the current move is highlighted", cell.cur);
  const curStyle = await page.$eval("#pgn .mv.cur", (b) => {
    const cs = getComputedStyle(b);
    return { bg: cs.backgroundColor, outline: `${cs.outlineStyle} ${cs.outlineWidth}`, san: getComputedStyle(b.querySelector(".san")).color };
  });
  check("…strongly: brighter fill and white text, no outline", curStyle.bg === "rgb(74, 69, 65)" && /^none/.test(curStyle.outline) && curStyle.san === "rgb(255, 255, 255)", JSON.stringify(curStyle));
  const onBoard = await page.evaluate(() => {
    const badges = [...document.querySelectorAll("#board .gb")];
    const cur = document.querySelector("#pgn .mv.cur .gb");
    return {
      n: badges.length,
      onLast: badges.every((b) => b.closest(".sq").classList.contains("last")),
      same: !!(badges[0] && cur && badges[0].className === cur.className),
      label: document.getElementById("board").getAttribute("aria-label"),
    };
  });
  check("the board shows the move's grade on the square it went to, and says it", onBoard.n === 1 && onBoard.onLast && onBoard.same && /, best$/.test(onBoard.label), JSON.stringify(onBoard));
  await page.click('#pgn .mv[data-ply="5"]');
  check("clicking a move goes there", (await ply()) === 5);

  // ---- scrubbing on the tracks ----
  const box = await page.$eval("#tracks svg", (s) => {
    const r = s.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const xOf = (p) => box.x + 68 + (p / 60) * (box.w - 102);
  await page.mouse.click(xOf(20), box.y + 20);
  check("clicking a track scrubs the board", (await ply()) === 20, String(await ply()));
  await page.mouse.move(xOf(4), box.y + box.h - 10);
  await page.mouse.down();
  const seen = [];
  for (const p of [6, 8, 10, 12]) {
    await page.mouse.move(xOf(p), box.y + 70);
    seen.push(await ply());
  }
  await page.mouse.up();
  check("dragging scrubs in real time", seen.join() === "6,8,10,12", seen.join());
  await page.mouse.move(xOf(ANOMALY_PLIES.freeze), box.y + 30);
  check("hovering reads out the move under the pointer", /Freeze/.test(await readout()) && (await page.$eval("#readout", (e) => e.classList.contains("hovering"))));
  await page.mouse.move(box.x + box.w / 2, box.y - 200);
  check("…and goes back when the pointer leaves", !(await page.$eval("#readout", (e) => e.classList.contains("hovering"))));

  // ---- flip ----
  await page.keyboard.press("f");
  check("F flips the board and the bars", (await bottomSquare()) === "a8" && /Sparring/.test(await page.textContent("#barBottom")));
  await page.click("#flip");
  check("…and the button flips it back", (await bottomSquare()) === "h1");

  // ---- verdict strip and dialogs ----
  const v = await page.evaluate(() => ({
    subject: document.getElementById("vSubject").textContent,
    tag: document.getElementById("vTag").textContent,
    text: document.getElementById("vText").textContent,
    labels: [...document.querySelectorAll("#metrics dt")].map((d) => d.textContent),
    values: [...document.querySelectorAll("#metrics dd")].map((d) => d.textContent),
  }));
  check("verdict strip: level and headline", /Mover/.test(v.subject) && v.tag === "Very unusual" && v.text === "Whole game, 18 telling moves", JSON.stringify(v));
  check("…eight metrics, the advanced ones included", v.labels.join() === "CPL,TOP-1,TOP-3,Only moves,Z-score,Turning,Clock entropy,IPR" && v.values[3] === "1/2" && /^[+\u2212]?\d+\.\d$/.test(v.values[4]), JSON.stringify(v));
  const words = await page.$eval("#app", (e) => e.textContent);
  check("no verdict words: nothing says cheat, engine use or clean", !/cheat|toggl|clean|engine user|engine correlation/i.test(words));
  await page.click("#reportGuide");
  const guide = await page.textContent("#guideDlg");
  check("Report guide points to chess.com's Report option", (await page.$eval("#guideDlg", (d) => d.open)) && /Report option/.test(guide) &&
    (await page.getAttribute("#guideDlg a", "href")) === "https://www.chess.com/member/Mover", guide.slice(0, 120));
  await page.keyboard.press("Escape");
  check("…and closes with Escape", !(await page.$eval("#guideDlg", (d) => d.open)));
  await page.click("#about");
  check("? explains the numbers and their limits", (await page.$eval("#aboutDlg", (d) => d.open)) && /Nothing here is a finding/.test(await page.textContent("#aboutDlg")));
  await page.keyboard.press("Escape");
  const controls = await page.$$eval("button, a", (els) => els.map((e) => e.textContent.trim().toLowerCase()));
  check("no export, copy or share controls", !controls.some((t) => /export|copy|share|download/.test(t)));

  if (shots) {
    await page.click(`#pgn .mv[data-ply="${ANOMALY_PLIES.onlyFound}"]`);
    await page.mouse.move(0, 0);
    await until(() => page.evaluate(() => document.getAnimations().every((a) => a.playState !== "running")), 3000, 20); // pieces landed
    await page.screenshot({ path: path.join(shots, "theater.png") });
  }

  // A smaller laptop screen: still one screen, nothing cut off.
  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(300);
  const small = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const board = r("#board");
    const tracks = r("#tracks svg");
    return {
      overflow: document.documentElement.scrollHeight - innerHeight,
      square: Math.abs(board.width - board.height) < 1,
      boardFits: board.top >= 0 && r("#barBottom").bottom <= r(".transport").top + 1,
      tracksFit: tracks.bottom <= innerHeight && tracks.width > 400,
      readoutFits: (() => { const e = document.getElementById("readout"); return e.scrollWidth <= e.clientWidth; })(),
      board: Math.round(board.width),
    };
  });
  check("at 1280×720: one screen, square board, nothing cut off", small.overflow <= 0 && small.square && small.boardFits && small.tracksFit && small.readoutFits, JSON.stringify(small));
  if (shots) await page.screenshot({ path: path.join(shots, "theater-1280.png") });
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- playback ----
  await page.click(`#pgn .mv[data-ply="${ANOMALY_PLIES.onlyFound - 1}"]`);
  check("slow on anomalies is on by default", await page.$eval("#slow", (c) => c.checked));
  let thinking = false;
  const t0 = Date.now();
  await page.click("#play");
  await until(async () => {
    if (await page.$(".pclock.thinking")) thinking = true;
    return (await ply()) === ANOMALY_PLIES.onlyFound;
  }, 10000, 50);
  const took = Date.now() - t0;
  await page.click("#play");
  check("at an anomaly the mover's clock runs for as long as they thought (4 s)", thinking && took >= 3700 && took < 6500, `${took} ms`);

  await page.click("#slow");
  await page.keyboard.press("Home");
  thinking = false;
  await page.click("#play");
  const ended = await until(async () => {
    if (await page.$(".pclock.thinking")) thinking = true;
    return /End of the list/.test(await readout());
  }, 70000, 100);
  check("with slowing off it plays straight through to the end of the list", ended && !thinking && (await ply()) === 60 && (await page.textContent("#playText")) === "Play");

  // ---- a titled player is never judged ----
  const setTitle = (title) => page.evaluate(async (t) => {
    const { statusCache = {} } = await chrome.storage.local.get("statusCache");
    if (t) statusCache.mover = { s: "active", t: Date.now(), title: t };
    else delete statusCache.mover;
    await chrome.storage.local.set({ statusCache });
  }, title);
  const reloadMover = async () => {
    await page.goto(ext("ui/theater.html?user=Mover"));
    await until(async () => (await page.$$("#pgn .mv[data-ply]")).length === 60, 8000);
  };
  await setTitle("FM");
  await reloadMover();
  const na = await page.evaluate(() => ({
    tag: document.getElementById("vTag").textContent,
    text: document.getElementById("vText").textContent,
    list: document.querySelector("#games .g .tag").textContent,
    pooled: document.getElementById("pooled").textContent,
  }));
  check("a titled player isn't judged: no level", na.tag === "Titled" && na.text === "Titled (FM), not judged" && na.list === "Titled" && /not judged/.test(na.pooled), JSON.stringify(na));
  await setTitle(null);
  await reloadMover();
  check("…and a level again without the title", (await page.textContent("#vTag")) === "Very unusual");

  // ---- killswitch ----
  await page.keyboard.press("Home");
  await page.click("#play");
  await until(async () => (await ply()) >= 2, 5000);
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/333");
  await page.bringToFront();
  check("live game: the theater hides", await until(() => page.evaluate(() => document.getElementById("app").hidden && !document.getElementById("lock").hidden), 4000));
  const lockLook = await page.$eval("#lock .lockbox", (e) => ({ edge: getComputedStyle(e).borderLeftColor, head: getComputedStyle(e.querySelector(".lockhead")).color }));
  check("…behind an amber lock box, as on every screen", lockLook.edge === "rgb(251, 179, 21)" && lockLook.head === "rgb(251, 179, 21)", JSON.stringify(lockLook));
  check("…saying that nothing is running (no scan was)", /^Nothing is running/.test(await page.textContent("#lockMore")), await page.textContent("#lockMore"));
  const frozen = await ply();
  await sleep(1500);
  check("…and playback stops", (await ply()) === frozen, `${frozen} -> ${await ply()}`);
  await live.close();
  check("game over: it comes back, still paused", await until(() => page.evaluate(() => !document.getElementById("app").hidden), 6000) &&
    (await page.textContent("#playText")) === "Play" && (await ply()) === frozen);

  // ---- two games: playback moves on ----
  await page.goto(ext("ui/theater.html?user=BotF"));
  check("BotF: both analysed games listed", await until(async () => (await page.$$("#games .g:not([disabled])")).length === 2, 8000));
  check("Black at the bottom for Black's games, light square in the corner", (await bottomSquare()) === "a8" && (await page.$eval("#board .sq:last-child", (e) => e.classList.contains("light"))));
  await page.keyboard.press("End");
  await page.click("#play");
  check("at the end of a game, the next one starts", await until(() => page.$eval("#games li:nth-child(2) .g", (b) => b.getAttribute("aria-current") === "true"), 6000));
  await page.click("#play");

  // ---- scan: BotF's archive has one new game; the engine analyses it, the killswitch pauses it ----
  await page.click("#scan");
  check("scan: the new game is queued above the analysed ones", await until(async () => (await page.$$("#games .g")).length === 3, 10000));
  const freshTag = () => page.textContent("#games li:first-child .tag");
  const started = await until(async () => /^\d+\/21$/.test(await freshTag()) && Number((await freshTag()).split("/")[0]) >= 2, 30000, 50);
  check("…and analysed position by position", started, await freshTag());
  const live2 = await context.newPage();
  await live2.goto("https://www.chess.com/game/live/444");
  await page.bringToFront();
  const hidden = await until(() => page.evaluate(() => document.getElementById("app").hidden), 4000);
  await sleep(500);
  const before = await freshTag();
  await sleep(2000);
  const after = await freshTag();
  check("live game during a scan: the page hides and the analysis stops", hidden && before === after && /^\d+\/21$/.test(before), `${before} -> ${after}`);
  await live2.close();
  const finished = await until(async () => /Latest 3 rapid games: 1 analysed now, 2 already analysed/.test(await page.textContent("#scanStatus")), 400000, 500);
  check("…and finishes once the game is over", finished, await page.textContent("#scanStatus"));
  const freshDone = await page.$eval("#games li:first-child .g", (b) => ({ disabled: b.disabled, tag: b.querySelector(".tag").textContent, opp: b.querySelector(".opp").textContent }));
  check("the new game gets a level and can be replayed", !freshDone.disabled && /^(Typical|Unusual|Very unusual|Few moves)$/.test(freshDone.tag) && /Tester/.test(freshDone.opp), JSON.stringify(freshDone));
  const pooled = await page.textContent("#pooled");
  const pooledN = Number((pooled.match(/Across (\d+) rapid games?/) || [])[1]);
  const pooledShort = Number((pooled.match(/\+(\d+) too short/) || [, 0])[1]);
  check("the pooled line counts one time control's games, the short ones apart", pooledN >= 1 && pooledN + pooledShort === 3, pooled);

  check("no script errors on the page", errors.length === 0, errors.slice(0, 3).join(" | "));

  // ---- ways in ----
  await page.goto(ext("ui/player.html?user=BotF"));
  await until(async () => (await page.$$("#games tbody tr")).length >= 2, 8000);
  check("the overview links to the theater", (await page.getAttribute("#replayAll", "href")) === "theater.html?user=BotF" &&
    /^theater\.html\?user=BotF&game=/.test(await page.getAttribute("#detailMeta a.replay", "href")));
  // (the popup's ways in are tested in the popup suite)
  await page.close();
}
