// Loaded first by every FishFryer page. Once this copy's date has passed (see release.js), we
// replace the page with a box saying where to get the newest version. In the last two weeks
// the popup shows the date. This all runs on this computer; nothing is sent anywhere.

import { releaseStatus, RELEASES_URL } from "./release.js";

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
html[data-expired] body { display: block !important; overflow: auto !important; height: auto !important; }
html[data-expired] body > :not(#ffExpired) { display: none !important; }
#ffExpired {
  box-sizing: border-box; max-width: 520px; margin: ${isPopup ? "12px" : "16vh auto 0"};
  padding: 16px 18px; background: var(--side, #18181b); border: 1px solid var(--edge, #3f3f46);
  border-left: 2px solid var(--text, #e4e4e7); border-radius: 2px;
  font: 13px/1.55 Inter, system-ui, sans-serif; color: var(--dim, #a1a1aa);
}
#ffExpired .tag { font: 600 11px/1 "JetBrains Mono", ui-monospace, monospace; letter-spacing: .08em; color: var(--text, #e4e4e7); }
#ffExpired h1 { margin: 10px 0 8px; font-size: 15px; font-weight: 600; color: var(--text, #e4e4e7); letter-spacing: -.01em; }
#ffExpired p { margin: 0 0 8px; }
#ffExpired ol { margin: 0 0 8px; padding-left: 20px; }
#ffExpired a { color: var(--text, #e4e4e7); overflow-wrap: anywhere; }
#ffExpired code { font: 12px "JetBrains Mono", ui-monospace, monospace; color: var(--text, #e4e4e7); }
.ff-expiring {
  margin: 0; padding: 6px 12px; border-left: 2px solid var(--warn, #fbb315);
  background: var(--warn-wash, rgba(251, 179, 21, .06)); color: var(--dim, #a1a1aa); font-size: 12px; line-height: 1.45;
}
.ff-expiring a { color: var(--text, #e4e4e7); overflow-wrap: anywhere; }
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
  box.append(el("div", `OUT OF DATE · VERSION ${version}`.trim(), { class: "tag" }));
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
  const st = releaseStatus();
  if (st.state === "expired") showExpired(st);
  else if (st.state === "warn") showExpiring(st);
}

check();
// Check again whenever the page comes back into view, in case it was left open past the date.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") check();
});
