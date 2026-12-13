// Loaded first by every FishFryer page. While FishFryer is switched off (see available.js), we
// replace the page with "Coming Soon" and a link to the source. Otherwise, once this copy's
// date has passed (see release.js), we replace the page with a box saying where to get the
// newest version, and in the last two weeks the popup shows the date. This all runs on this
// computer; nothing is sent anywhere.

import { releaseStatus, RELEASES_URL } from "./release.js";
import { AVAILABLE, SOURCE_URL } from "./available.js";

const isPopup = location.pathname.includes("/popup/");
const version = (() => {
  try {
    return chrome.runtime.getManifest().version;
  } catch {
    return "";
  }
})();
const longDate = (d) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

const STYLE = `
html[data-off] { overflow: auto !important; scrollbar-gutter: auto !important; }
html[data-off] body { display: block !important; overflow: auto !important; height: auto !important; min-height: 0 !important; min-width: 0 !important; }
html[data-off] body > :not(#ffComingSoon) { display: none !important; }
#ffComingSoon {
  box-sizing: border-box; max-width: 520px; margin: ${isPopup ? "32px 28px" : "24vh auto 0"}; text-align: center;
  font: 14px/1.5 var(--sans, system-ui, sans-serif); color: var(--text, #f7f3ee);
}
#ffComingSoon h1 { margin: 0 0 20px; font-size: ${isPopup ? 24 : 36}px; font-weight: 700; letter-spacing: -.02em; }
#ffComingSoon a {
  display: inline-block; padding: 10px 18px; border-radius: 6px; white-space: nowrap;
  background: var(--accent, #c8312e); color: #fff; font-weight: 600; text-decoration: none;
}
#ffComingSoon a:hover { background: var(--accent-hover, #d0342f); }
#ffComingSoon a:focus-visible { outline: 2px solid var(--text, #f7f3ee); outline-offset: 2px; }
html[data-expired] body { display: block !important; overflow: auto !important; height: auto !important; }
html[data-expired] body > :not(#ffExpired) { display: none !important; }
#ffExpired {
  box-sizing: border-box; max-width: 520px; margin: ${isPopup ? "12px" : "16vh auto 0"};
  padding: 16px 18px; background: var(--side, #312e2b); border: 1px solid var(--edge, #4f4a45);
  border-left: 4px solid var(--text, #f7f3ee); border-radius: 8px;
  font: 13px/1.55 var(--sans, system-ui, sans-serif); color: var(--dim, #cfc8c0);
}
#ffExpired .tag { font: 600 12px/1 var(--sans, system-ui, sans-serif); color: var(--text, #f7f3ee); }
#ffExpired h1 { margin: 10px 0 8px; font-size: 15px; font-weight: 600; color: var(--text, #f7f3ee); letter-spacing: -.01em; }
#ffExpired p { margin: 0 0 8px; }
#ffExpired ol { margin: 0 0 8px; padding-left: 20px; }
#ffExpired a { color: var(--text, #f7f3ee); overflow-wrap: anywhere; }
#ffExpired code { font: 12px ui-monospace, Menlo, Consolas, monospace; color: var(--text, #f7f3ee); }
.ff-expiring {
  margin: 0; padding: 6px 12px; border-left: 2px solid var(--warn, #fbb315);
  background: var(--warn-wash, rgba(251, 179, 21, .06)); color: var(--dim, #cfc8c0); font-size: 12px; line-height: 1.45;
}
.ff-expiring a { color: var(--text, #f7f3ee); overflow-wrap: anywhere; }
`;

function addStyle() {
  if (document.getElementById("ffExpiryStyle")) return;
  const style = document.createElement("style");
  style.id = "ffExpiryStyle";
  style.textContent = STYLE;
  document.head.append(style);
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function link() {
  return el("a", "github.com/kerme232/Fishfryer/releases", { href: RELEASES_URL, target: "_blank", rel: "noopener" });
}

function showExpired(st) {
  if (document.getElementById("ffExpired")) return;
  addStyle();
  const box = el("section", "", { id: "ffExpired", role: "alert" });
  box.append(el("div", `Out of date: version ${version}`.trim(), { class: "tag" }));
  box.append(el("h1", `This version of FishFryer stopped working on ${longDate(st.end)}.`));
  box.append(el("p", "Versions downloaded from GitHub can't update themselves, so each one works for about two months. To update:"));
  const steps = el("ol");
  const get = el("li", "Download the newest zip from ");
  get.append(link(), ".");
  steps.append(get);
  steps.append(el("li", "Unzip it and copy everything inside into your FishFryer folder, replacing the old files."));
  const reload = el("li", "Open ");
  reload.append(el("code", "chrome://extensions"), " and click ↻ (Reload) on FishFryer.");
  steps.append(reload);
  box.append(steps);
  box.append(el("p", "Your saved analyses and settings stay, as long as you use the same folder."));
  document.body.prepend(box);
  document.documentElement.dataset.expired = "1";
}

function showComingSoon() {
  if (document.getElementById("ffComingSoon")) return;
  addStyle();
  const box = el("main", "", { id: "ffComingSoon" });
  box.append(el("h1", "Coming Soon"));
  box.append(el("a", "Inspect GitHub Source", { href: SOURCE_URL, target: "_blank", rel: "noopener" }));
  document.body.prepend(box);
  document.documentElement.dataset.off = "1";
}

function showExpiring(st) {
  if (!isPopup || document.getElementById("ffExpiring")) return;
  addStyle();
  const days = st.daysLeft === 1 ? "tomorrow" : `in ${st.daysLeft} days`;
  const note = el("p", `This version stops working on ${longDate(st.end)} (${days}). Newer versions: `, {
    id: "ffExpiring",
    class: "ff-expiring",
  });
  note.append(link());
  const top = document.querySelector("header");
  if (top) top.after(note);
  else document.body.prepend(note);
}

function check() {
  if (!AVAILABLE) return showComingSoon();
  const st = releaseStatus();
  if (st.state === "expired") showExpired(st);
  else if (st.state === "warn") showExpiring(st);
}

check();
// Check again whenever the page comes back into view, in case it was left open past the date.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") check();
});
