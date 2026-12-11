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

$("bans").addEventListener("click", async () => {
  const user = $("user").value.trim();
  if (user) await chrome.storage.sync.set({ username: user });
  const url = chrome.runtime.getURL("ui/bans.html") + (user ? `?user=${encodeURIComponent(user)}` : "");
  await chrome.tabs.create({ url });
  window.close();
});
