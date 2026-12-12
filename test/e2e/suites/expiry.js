// Out-of-date copies (shared/release.js), with the page's clock moved. From the expiry date
// on, every FishFryer page points to the newest version instead of showing itself, and the
// engine and chess.com requests refuse to start. In the last two weeks before it, only the
// popup mentions the date. Before that, nothing shows.

import { EXPIRES, WARN_DAYS } from "../../../shared/release.js";

const PAGES = ["popup/popup.html", "ui/game.html", "ui/player.html", "ui/bans.html", "ui/theater.html"];

export default async function expiry({ context, ext, check, until, shots, path }) {
  const [y, m, d] = EXPIRES.split("-").map(Number);
  const daysBefore = (n) => new Date(y, m - 1, d - n, 10, 0, 0);

  const open = async (file, when) => {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(when);
    await page.goto(ext(file));
    return { page, errors };
  };
  const read = (page) =>
    page.evaluate(() => {
      const box = document.getElementById("ffExpired");
      const note = document.getElementById("ffExpiring");
      return {
        box: !!box && box.getBoundingClientRect().height > 0,
        text: box ? box.innerText : "",
        rest: [...document.body.children].filter((e) => e.id !== "ffExpired").every((e) => getComputedStyle(e).display === "none"),
        note: !!note && note.getBoundingClientRect().height > 0,
        noteText: note ? note.innerText : "",
      };
    });

  for (const file of PAGES) {
    const { page, errors } = await open(file, daysBefore(0));
    await until(() => page.evaluate(() => !!document.getElementById("ffExpired")), 4000);
    const s = await read(page);
    check(
      `${file}, out of date: shows where to get the newest version, and nothing else`,
      s.box && s.rest && /OUT OF DATE · VERSION \d+\.\d+\.\d+/.test(s.text) && s.text.includes("github.com/kerme232/Fishfryer/releases") && /chrome:\/\/extensions/.test(s.text),
      s.text.slice(0, 90)
    );
    check(`${file}, out of date: no page errors`, errors.length === 0, errors[0]);
    if (shots && (file.includes("popup") || file.includes("game"))) {
      await page.screenshot({ path: path.join(shots, `expired-${path.basename(file, ".html")}.png`) });
    }
    if (file === "ui/game.html") {
      const refusals = await page.evaluate(async () => {
        const { Engine } = await import(chrome.runtime.getURL("engine/uci.js"));
        const { archives } = await import(chrome.runtime.getURL("api/chesscom.js"));
        const why = async (p) => p.then(() => "went ahead", (e) => e.message);
        return { engine: await why(new Engine().start()), api: await why(archives("someone")) };
      });
      check("out of date: the engine refuses to start", /out of date/.test(refusals.engine), refusals.engine);
      check("out of date: chess.com requests are refused", /out of date/.test(refusals.api), refusals.api);
    }
    await page.close();
  }

  {
    const { page } = await open("popup/popup.html", daysBefore(5));
    await until(() => page.evaluate(() => !!document.getElementById("ffExpiring")), 4000);
    const s = await read(page);
    check("popup, 5 days before: mentions the date and where to get newer versions", s.note && !s.box && /in 5 days/.test(s.noteText) && s.noteText.includes("github.com/kerme232/Fishfryer/releases"), s.noteText);
    if (shots) await page.screenshot({ path: path.join(shots, "expiring-popup.png") });
    await page.close();
  }
  {
    const { page } = await open("ui/game.html", daysBefore(5));
    await page.waitForTimeout(500);
    const s = await read(page);
    check("game page, 5 days before: works as usual, no notice", !s.box && !s.note && !s.rest);
    await page.close();
  }
  {
    const { page } = await open("popup/popup.html", daysBefore(WARN_DAYS + 1));
    await page.waitForTimeout(500);
    const s = await read(page);
    check(`popup, ${WARN_DAYS + 1} days before: no notice yet`, !s.box && !s.note);
    await page.close();
  }
}
