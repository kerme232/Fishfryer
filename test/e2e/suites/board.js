// The Replay Theater's board in motion, on a short scripted game (no engine). Pieces slide,
// taken pieces fade where they stood (en passant too), castling moves both pieces, a promoting
// pawn turns into its new piece, a king in check is marked, and the result shows on the kings
// at the end. Stepping back brings taken pieces back. Each kind of move has a sound you can
// turn off (it stays off). With reduced motion nothing slides; scrubbing the timeline is silent.

import { scriptedGame } from "../synthetic.js";

export default async function board({ context, ext, check, until, sleep, shots, path }) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(ext("ui/theater.html"));
  await until(() => page.evaluate(() => !document.getElementById("app").hidden), 5000);
  await page.evaluate(async (rec) => {
    const { putAnalysis } = await import(chrome.runtime.getURL("api/cache.js"));
    await putAnalysis(rec);
    await chrome.storage.sync.remove("theater");
  }, scriptedGame());

  const open = async () => {
    await page.goto(ext("ui/theater.html?user=Scripter"));
    const ok = await until(async () => (await page.$$("#pgn .mv[data-ply]")).length === 7, 8000);
    await page.evaluate(() => {
      window.heard = [];
      document.addEventListener("fishfryer:sound", (e) => window.heard.push(e.detail.kind));
    });
    return ok;
  };
  check("board: the scripted game loads", await open());

  const heard = () => page.evaluate(() => window.heard.splice(0).join());
  const at = (sq) => page.$eval(`#board .sq[data-sq="${sq}"]`, (c) => (c.querySelector("img:not(.ghost)") || { dataset: {} }).dataset.piece || "");
  const flying = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest("#board .sq img")).length);
  const settled = () => until(async () => (await flying()) === 0 && (await page.$$("#board img.ghost")).length === 0, 3000, 20);
  const ghostSquares = () => page.$$eval("#board img.ghost", (els) => els.map((g) => g.closest(".sq").dataset.sq).sort().join());
  const pieces = () => page.$$eval("#board img:not(.ghost)", (els) => els.length);
  const marked = (cls) => page.$$eval(`#board .sq.${cls}`, (els) => els.map((e) => e.dataset.sq).sort().join());
  const ply = async () => Number(((await page.textContent("#plyText")).match(/Ply (\d+)/) || [])[1]);
  // Screenshots of a move in motion. We pause every animation the move starts right away (a
  // busy machine could otherwise finish it before the screenshot), take one at each of
  // `pictures` ([file, ms]), check the board with `during`, then let the animations go.
  const inMotion = async (key, pictures, during) => {
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      window.letGo = () => {
        Element.prototype.animate = animate;
        document.getAnimations().forEach((a) => a.play());
      };
      Element.prototype.animate = function (...args) {
        const a = animate.apply(this, args);
        a.pause();
        return a;
      };
    });
    await page.keyboard.press(key);
    await until(() => page.evaluate(() => document.getAnimations().some((a) => a.playState === "paused")), 3000, 10);
    for (const [file, ms] of pictures) {
      await page.evaluate((t) => document.getAnimations().forEach((a) => { if (a.playState === "paused") a.currentTime = t; }), ms);
      await page.locator("#boardArea").screenshot({ path: path.join(shots, file) });
    }
    const seen = await during();
    await page.evaluate(() => window.letGo());
    return seen;
  };

  check("board: the set-up position, 14 pieces", (await pieces()) === 14 && (await at("e5")) === "wP" && (await at("d5")) === "bP");

  // 1. exd6, en passant.
  await page.keyboard.press("ArrowRight");
  const ep = { flying: await flying(), ghosts: await ghostSquares() };
  check("a move slides, and a pawn taken en passant fades on its own square", ep.flying >= 1 && ep.ghosts === "d5", JSON.stringify(ep));
  await settled();
  check("…then it's gone and the pawn stands on d6", (await at("d6")) === "wP" && (await at("d5")) === "" && (await at("e5")) === "" && (await pieces()) === 13);
  check("…with the capture sound", (await heard()) === "capture");

  await page.keyboard.press("ArrowRight"); // 1... Rd8
  await settled();
  check("an ordinary move has the move sound", (await heard()) === "move");

  // 2. O-O: king and rook both slide.
  await page.keyboard.press("ArrowRight");
  const castling = await flying();
  await settled();
  check("castling slides the king and the rook", castling >= 2 && (await at("g1")) === "wK" && (await at("f1")) === "wR" && (await at("e1")) === "" && (await at("h1")) === "", String(castling));
  check("…with the castling sound", (await heard()) === "castle");

  // 2... Rxd6
  let taken;
  if (shots) taken = await inMotion("ArrowRight", [["board-slide.png", 60], ["board-capture.png", 140]], ghostSquares); // mid-slide; then landing, with the taken pawn fading
  else {
    await page.keyboard.press("ArrowRight");
    taken = await ghostSquares();
  }
  await settled();
  check("a capture: the taken piece fades under the one that lands", taken === "d6" && (await at("d6")) === "bR" && (await pieces()) === 12, taken);
  check("…with the capture sound", (await heard()) === "capture");

  // 3. b8=Q+
  await page.keyboard.press("ArrowRight");
  const promoting = await flying();
  await settled();
  check("a promotion slides the pawn and it becomes a queen", promoting >= 1 && (await at("b8")) === "wQ" && (await at("b7")) === "", String(promoting));
  check("…the king in check is marked", (await marked("check")) === "g8" && (await marked("mate")) === "");
  if (shots) {
    await sleep(600); // let the check flash finish
    await page.locator("#boardArea").screenshot({ path: path.join(shots, "board-check.png") });
  }
  check("…with the check sound", (await heard()) === "check");

  await page.keyboard.press("ArrowRight"); // 3... Rd8
  await settled();
  check("the check mark goes once the check is blocked", (await marked("check")) === "" && (await heard()) === "move");

  // 4. Qxd8#
  await page.keyboard.press("ArrowRight");
  await settled();
  check("checkmate: the king's square is marked deeper", (await marked("check")) === "g8" && (await marked("mate")) === "g8");
  const marks = await page.$$eval("#board .mark", (els) => els.map((m) => `${m.closest(".sq").dataset.sq}:${m.textContent}:${m.className.split(" ")[1]}`).sort().join());
  check("…and the result shows on the kings", marks === "g1:1:win,g8:0:loss", marks);
  check("…the mark says how the game ended", /checkmate/.test(await page.getAttribute("#board .mark", "title")));
  if (shots) {
    await sleep(600);
    await page.locator("#boardArea").screenshot({ path: path.join(shots, "board-mate.png") });
  }
  await sleep(400);
  check("…with the check sound, then the end of the game", (await heard()) === "check,end");

  // Back one: the queen slides back to b8 and the rook it took comes back.
  await page.keyboard.press("ArrowLeft");
  const back = await flying();
  await settled();
  check("stepping back slides the move back and brings the taken piece back", back >= 2 && (await at("b8")) === "wQ" && (await at("d8")) === "bR" && (await pieces()) === 12, String(back));
  check("…the result marks and the mate mark go (the rook had blocked the check)", (await page.$$("#board .mark")).length === 0 && (await marked("check")) === "" && (await marked("mate")) === "");
  check("…with a plain move sound", (await heard()) === "move");

  // Home: everything slides back to the start at once.
  await page.keyboard.press("Home");
  const home = await flying();
  await settled();
  const start = await Promise.all(["e1", "h1", "e5", "b7", "c8", "d5"].map(at));
  check("Home slides every piece back to the start", home >= 4 && start.join() === "wK,wR,wP,wP,bR,bP" && (await pieces()) === 14, `${home} ${start.join()}`);
  check("…with one move sound", (await heard()) === "move");
  await page.keyboard.press("End");
  await settled();
  await sleep(400);
  check("End jumps to the finish with its sounds", (await ply()) === 7 && (await heard()) === "check,end" && (await at("d8")) === "wQ");

  // Scrubbing the timeline is silent and instant.
  const box = await page.$eval("#tracks svg", (s) => {
    const r = s.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width };
  });
  await page.mouse.click(box.x + 68 + (2 / 7) * (box.w - 102), box.y + 20);
  check("scrubbing jumps without sliding or sound", (await ply()) === 2 && (await flying()) === 0 && (await heard()) === "", String(await ply()));

  // Sound off, and it's remembered.
  await page.click("#sound");
  await page.keyboard.press("ArrowRight");
  await settled();
  check("sound off: moves are silent", (await heard()) === "" && !(await page.isChecked("#sound")));
  await open();
  check("…and it stays off", !(await page.isChecked("#sound")));
  await page.keyboard.press("ArrowRight");
  await settled();
  check("…after a reload too", (await heard()) === "");
  await page.keyboard.press("m");
  await page.keyboard.press("ArrowRight");
  await settled();
  check("M turns it back on", (await page.isChecked("#sound")) && (await heard()) === "move");

  // Reduced motion: no sliding.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("ArrowRight");
  check("with reduced motion, pieces don't slide", (await flying()) === 0 && (await ghostSquares()) === "" && (await at("g1")) === "wK" && (await at("f1")) === "wR");
  await page.emulateMedia({ reducedMotion: null });

  check("board: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
