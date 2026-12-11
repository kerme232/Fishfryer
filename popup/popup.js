import { LockClient } from "../shared/lock-client.js";
import { describeLock } from "../shared/lock-core.js";

const $ = (id) => document.getElementById(id);
const lock = new LockClient({ pollMs: 1500 });

lock.onChange((l) => {
  $("status").className = `status ${l.pending ? "pending" : l.locked ? "locked" : "ready"}`;
  $("statusText").textContent = l.pending ? "Checking…" : l.locked ? describeLock(l) : "Ready. No live game on screen.";
});

chrome.storage.sync.get({ username: "" }).then(({ username }) => ($("user").value = username));
$("user").addEventListener("change", () => chrome.storage.sync.set({ username: $("user").value.trim() }));

// withUser: open the page on the username above (the overview opens on its list of players).
async function open(page, withUser = true) {
  const user = $("user").value.trim();
  if (user) await chrome.storage.sync.set({ username: user });
  const url = chrome.runtime.getURL(page) + (user && withUser ? `?user=${encodeURIComponent(user)}` : "");
  await chrome.tabs.create({ url });
  window.close();
}
$("bans").addEventListener("click", () => open("ui/bans.html"));
$("analyse").addEventListener("click", () => open("ui/game.html"));
$("player").addEventListener("click", () => open("ui/player.html", false));
$("theater").addEventListener("click", () => open("ui/theater.html", false));
