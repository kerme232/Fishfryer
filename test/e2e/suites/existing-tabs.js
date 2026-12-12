// chess.com tabs that were open before FishFryer started. Chrome doesn't add content scripts
// to pages already open when an extension is installed, updated, reloaded or turned back on,
// so the background has to find those tabs and add the guard itself.
//
// We can't do a real reload (Chromium won't reload an extension loaded from the command
// line), so we fake one: switch off the tabs' guards, wipe storage.session (a reload wipes it)
// and stop the service worker. It then starts from scratch on the next message, just as it
// does after an install or reload.

export default async function existingTabs({ context, ext, check, until, sleep }) {
  const live = await context.newPage();
  await live.goto("https://www.chess.com/game/live/111");
  const member = await context.newPage();
  await member.goto("https://www.chess.com/member/someone");

  const probe = await context.newPage();
  await probe.goto(ext("ui/bans.html"));
  const lockState = () => probe.evaluate(() => chrome.runtime.sendMessage({ type: "get-lock" }));
  // The toolbar after the restart: the icon Chrome last took, the tooltip and the badge.
  const toolbar = () => probe.evaluate(async () => ({
    icon: (await chrome.storage.session.get("toolbarIcon")).toolbarIcon,
    title: await chrome.action.getTitle({}),
    badge: await chrome.action.getBadgeText({}),
  }));
  const toolbarIs = (icon, title) => until(async () => {
    const t = await toolbar();
    return t.icon === icon && title.test(t.title) && t.badge === "";
  }, 3000);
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

  const first = await lockState(); // wakes the worker, which starts from scratch
  check("after a restart with tabs already open: locked straight away", first.locked === true, JSON.stringify(first));
  check("…and the restarted background puts the grey icon and its tooltip up again, no badge", await toolbarIs("locked", /locked while a live game/), JSON.stringify(await toolbar()));
  check("the live tab is locked by its re-added guard within 3 s", await until(async () => {
    const l = await lockState();
    return l.locked && l.tabs.some((t) => t.path === "/game/live/111" && t.reason !== "checking");
  }, 3000), JSON.stringify(await lockState()));
  check("the profile tab is cleared once its guard reports", await until(async () => (await lockState()).tabs.every((t) => t.path !== "/member/someone"), 3000), JSON.stringify(await lockState()));

  await live.evaluate(() => window.endGame());
  check("the re-added guard sees the game end: unlocks within 6 s", await until(async () => !(await lockState()).locked, 6000), JSON.stringify(await lockState()));
  check("…and the toolbar icon and tooltip are back to normal", await toolbarIs("active", /^FishFryer$/), JSON.stringify(await toolbar()));

  // A background that can't work out the lock (here its storage fails) answers "locked", which
  // is what pages assume when it doesn't answer at all. It shows the grey icon until it recovers.
  await lockState(); // the worker is running
  const worker = context.serviceWorkers().find((w) => w.url().startsWith(ext(""))) || (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => {
    self.__realSessionGet = chrome.storage.session.get.bind(chrome.storage.session);
    chrome.storage.session.get = () => Promise.reject(new Error("storage unavailable (test)"));
  });
  const broken = await lockState();
  check("a background whose storage fails answers locked", broken.locked === true && broken.error === true, JSON.stringify(broken));
  check("…and shows the grey icon", await toolbarIs("locked", /locked/), JSON.stringify(await toolbar()));
  await worker.evaluate(() => { chrome.storage.session.get = self.__realSessionGet; });
  check("…and the full-colour icon once it works again", await until(async () => !(await lockState()).locked, 3000) && (await toolbarIs("active", /^FishFryer$/)), JSON.stringify(await toolbar()));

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
