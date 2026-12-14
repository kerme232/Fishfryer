// Docs pages: in "On this page", mark the heading that is in view. Without this script the
// list still works, it just doesn't follow the scroll.
(() => {
  const links = [...document.querySelectorAll(".dx-outline a[data-to]")];
  const heads = links.map((a) => document.getElementById(a.dataset.to)).filter(Boolean);
  if (!heads.length) return;
  let queued = false;
  const mark = () => {
    queued = false;
    let current = heads[0];
    for (const h of heads) if (h.getBoundingClientRect().top < 120) current = h;
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    if (atEnd) current = heads[heads.length - 1];
    for (const a of links) a.classList.toggle("on", a.dataset.to === current.id);
  };
  addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
})();
