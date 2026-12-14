// Links on this site never put a "#" in the address. A link to one part of a page names that
// part in data-to: on the same page it scrolls there; to another page, it opens that page and
// then scrolls there. The short addresses in _redirects show a page from a set part (AT).
// Without this script every link still opens the right page, just at the top.
(() => {
  const KEY = "ff-to";
  const AT = { "/privacy-policy": "privacy", "/privacypolicy": "privacy" };
  const SAME = { "/privacy-policy": "/terms", "/privacypolicy": "/terms" };
  // "/docs/index.html", "/docs/" and "/docs" are one page, as are "/terms.html" and "/terms".
  const norm = (p) => {
    p = p.replace(/\.html$/, "").replace(/\/index$/, "/");
    return p.length > 1 ? p.replace(/\/+$/, "") : p;
  };
  const here = () => { const p = norm(location.pathname); return SAME[p] || p; };

  const go = (id, behavior) => {
    const el = document.getElementById(id);
    if (!el) return false;
    el.scrollIntoView(behavior ? { block: "start", behavior } : { block: "start" });
    if (!el.hasAttribute("tabindex") && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName)) {
      el.setAttribute("tabindex", "-1");
    }
    el.focus({ preventScroll: true });
    return true;
  };

  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[data-to]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const to = a.dataset.to;
    if (norm(new URL(a.href, location.href).pathname) === here() && go(to)) {
      e.preventDefault();
      return;
    }
    try { sessionStorage.setItem(KEY, to); } catch { /* storage off: the page opens at the top */ }
  });

  let id = AT[norm(location.pathname)];
  try {
    const saved = sessionStorage.getItem(KEY);
    if (saved) { sessionStorage.removeItem(KEY); id = saved; }
  } catch { /* storage off */ }
  if (!id || !go(id, "instant")) return;
  const y = scrollY;
  // Fonts and pictures can still move things a little; land on the part again once they're in.
  addEventListener("load", () => { if (Math.abs(scrollY - y) < 2) go(id, "instant"); }, { once: true });
})();
