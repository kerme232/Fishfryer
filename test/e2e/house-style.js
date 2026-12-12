// Checks a page against the house style (ui/house.css), as the Theater and popup suites do:
// corners of 8px at most (the round move-grade badges aside), no shadows or gradients, no monospaced font, numbers with tabular figures, no
// grey too faint to read, only the house sheets, the 250px side pane if there is one, nothing
// wider than the window, and no export or share controls. Used by the analysis page, player
// overview and ban tracker suites.
export async function houseStyle(page, check, { name, sheets, mono, side = null, when = "" }) {
  const look = await page.evaluate(async (sel) => {
    await document.fonts.ready;
    const bad = [];
    const faint = [];
    const typewriter = [];
    const unreadable = ["rgb(107, 100, 94)", "rgb(138, 130, 122)", "rgb(79, 74, 69)", "rgb(61, 57, 54)"]; // --off, #8a827a (bars), --edge, --rule
    for (const e of document.querySelectorAll("*")) {
      const cs = getComputedStyle(e);
      const name = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${e.className && typeof e.className === "string" ? `.${e.className.split(" ")[0]}` : ""}`;
      const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map(parseFloat);
      if (radii.some((r) => r > 8) && !e.classList.contains("gb")) bad.push(`${name} radius ${radii.join("/")}`); // the move-grade discs are round
      if (cs.boxShadow !== "none") bad.push(`${name} shadow`);
      if (/gradient/.test(cs.backgroundImage)) bad.push(`${name} gradient`);
      if (/mono/i.test(cs.fontFamily) && e.tagName !== "CODE") typewriter.push(name);
      const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (text && e.getClientRects().length && unreadable.includes(cs.color)) faint.push(`${name} ${cs.color}`);
    }
    const mono = sel.filter((s) => {
      const node = document.querySelector(s);
      if (!node) return true;
      const cs = getComputedStyle(node);
      return !cs.fontVariantNumeric.includes("tabular-nums");
    });
    const sheets = [...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.getAttribute("href"));
    const controls = [...document.querySelectorAll("button, a")].map((e) => e.textContent.trim()).filter((t) => /export|download|copy|share|post|report to/i.test(t));
    const pane = document.querySelector(".side");
    return {
      bad, faint, mono, sheets, controls, typewriter,
      faintToken: getComputedStyle(document.documentElement).getPropertyValue("--faint").trim(),
      side: pane ? Math.round(pane.getBoundingClientRect().width) : null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, mono);
  const at = when ? ` (${when})` : "";
  check(`${name}: no corner over 8px, no shadows, no gradients${at}`, look.bad.length === 0, look.bad.slice(0, 5).join("; "));
  check(`${name}: no monospaced font; numbers with even-width digits${at}`, look.typewriter.length === 0 && look.mono.length === 0, JSON.stringify({ typewriter: look.typewriter.slice(0, 5), mono: look.mono }));
  check(`${name}: no text in a grey too faint to read; --faint is #aea59c${at}`, look.faint.length === 0 && look.faintToken === "#aea59c", `${look.faintToken} ${look.faint.slice(0, 5).join("; ")}`);
  check(`${name}: the house style only (no old theme)${at}`, look.sheets.join() === sheets, look.sheets.join());
  check(`${name}: ${side ? `${side}px side pane, ` : ""}nothing wider than the window${at}`, look.side === side && look.overflow <= 0, JSON.stringify({ side: look.side, overflow: look.overflow }));
  check(`${name}: no export, copy or share controls${at}`, look.controls.length === 0, JSON.stringify(look.controls));
}
