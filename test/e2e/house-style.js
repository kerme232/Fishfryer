// The house style (ui/house.css), checked the way the Theater and popup suites check theirs:
// square corners, no shadows or gradients, numbers in JetBrains Mono with tabular figures, no
// grey too faint to read, the house sheets only, the 250px side pane where there is one,
// nothing wider than the window, and no export or share controls. Shared by the analysis
// page, the player overview and the ban tracker suites.
export async function houseStyle(page, check, { name, sheets, mono, side = null, when = "" }) {
  const look = await page.evaluate(async (sel) => {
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
    const mono = sel.filter((s) => {
      const node = document.querySelector(s);
      if (!node) return true;
      const cs = getComputedStyle(node);
      return !(cs.fontFamily.includes("JetBrains Mono") && cs.fontVariantNumeric.includes("tabular-nums"));
    });
    const sheets = [...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.getAttribute("href"));
    const controls = [...document.querySelectorAll("button, a")].map((e) => e.textContent.trim()).filter((t) => /export|download|copy|share|post|report to/i.test(t));
    const pane = document.querySelector(".side");
    return {
      bad, faint, mono, sheets, controls,
      font: [...document.fonts].some((f) => f.family.replace(/"/g, "") === "JetBrains Mono" && f.status === "loaded"),
      faintToken: getComputedStyle(document.documentElement).getPropertyValue("--faint").trim(),
      side: pane ? Math.round(pane.getBoundingClientRect().width) : null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, mono);
  const at = when ? ` (${when})` : "";
  check(`${name}: no corner over 2px, no shadows, no gradients${at}`, look.bad.length === 0, look.bad.slice(0, 5).join("; "));
  check(`${name}: numbers in JetBrains Mono with tabular figures${at}`, look.font && look.mono.length === 0, JSON.stringify(look.mono));
  check(`${name}: no text in a grey too faint to read; --faint is #8a8a93${at}`, look.faint.length === 0 && look.faintToken === "#8a8a93", `${look.faintToken} ${look.faint.slice(0, 5).join("; ")}`);
  check(`${name}: the house style only (no old theme)${at}`, look.sheets.join() === sheets, look.sheets.join());
  check(`${name}: ${side ? `${side}px side pane, ` : ""}nothing wider than the window${at}`, look.side === side && look.overflow <= 0, JSON.stringify({ side: look.side, overflow: look.overflow }));
  check(`${name}: no export, copy or share controls${at}`, look.controls.length === 0, JSON.stringify(look.controls));
}
