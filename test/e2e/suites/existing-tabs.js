// chess.com tabs that were open before FishFryer started. Chrome does not add content
// scripts to pages that are already open when an extension is installed, updated,
// reloaded or switched back on, so the background has to find those tabs and add the
// guard itself.
//
// Simulated without a real reload (Chromium won't reload an extension loaded from the
// command line): the tabs' guards are switched off, storage.session is wiped (as a
// reload wipes it) and the service worker is stopped, so it starts from scratch on the
// next message, exactly as it does after an install or reload.

export default async function existingTabs({ context, ext, check, until, sleep }) {
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  const member = await context.newPage();
  await member.goto("https://www.chess.com/member/someone");

  const probe = await context.newPage();
  await probe.goto(ext("ui/bans.html"));
  const lockState = () => probe.evaluate(() => chrome.runtime.sendMessage({ type: "get-lock" }));
  const toolbarIcon = () => probe.evaluate(async () => (await chrome.storage.session.get("toolbarIcon")).toolbarIcon);
  check("before: the live game locks", await until(async () => (await lockState()).locked, 3000));

  // Cut every chess.com tab off from the extension and wipe the background's memory.
  await probe.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: ["https://www.chess.com/*", "https://chess.com/*"] });
    for (const t of tabs) {
      await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => window.__fishfryerGuard && window.__fishfryerGuard.stop() });
    }
    await chrome.storage.session.clear();
  });
  const cdp = await context.newCDPSession(probe);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await cdp.detach();
  await sleep(300);

  const first = await lockState(); // wakes the worker: it starts from scratch
  check("after a restart with tabs already open: locked straight away", first.locked === true, JSON.stringify(first));
  check("…and the restarted background puts the grey icon up again", await until(async () => (await toolbarIcon()) === "locked", 3000), await toolbarIcon());
  check("the live tab is locked by its re-added guard within 3 s", await until(async () => {
    const l = await lockState();
    return l.locked && l.tabs.some((t) => t.path === "/game/live/111" && t.reason !== "checking");
  }, 3000), JSON.stringify(await lockState()));
  check("the profile tab is cleared once its guard reports", await until(async () => (await lockState()).tabs.every((t) => t.path !== "/member/someone"), 3000), JSON.stringify(await lockState()));

  await live.evaluate(() => window.endGame());
  check("the re-added guard sees the game end: unlocks within 6 s", await until(async () => !(await lockState()).locked, 6000), JSON.stringify(await lockState()));
  check("…and the toolbar icon is back in full colour", await until(async () => (await toolbarIcon()) === "active", 3000), await toolbarIcon());

  // Injecting into a tab whose guard works hands over instead of starting a second one.
  const again = await probe.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://www.chess.com/game/live/111" });
    const before = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!window.__fishfryerGuard });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/live-guard.js"] });
    const after = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__fishfryerGuard.alive() });
    return { had: !!before[0].result, alive: after[0].result };
  });
  check("a second injection keeps one working guard", again.had && again.alive === true, JSON.stringify(again));

  await live.close();
  await member.close();
  await probe.close();
}
