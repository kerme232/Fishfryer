// Used by FishFryer's own pages. Starts out locked and only unlocks once the
// background confirms that no live game is on screen. Hears about changes three ways:
// a push message, a storage change, and its own check every few seconds.

const ANSWER_MS = 4000;

export class LockClient {
  constructor({ pollMs = 3000 } = {}) {
    this.lock = { locked: true, tabs: [], pending: true };
    this.listeners = new Set();

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === "lock") this.set(msg.lock);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "session" && changes.lock && changes.lock.newValue) this.set(changes.lock.newValue);
    });
    this.ready = this.refresh();
    this.timer = setInterval(() => this.refresh(), pollMs);
  }

  // Asks the background. No answer, a broken answer or a slow one (> ANSWER_MS) locks:
  // FishFryer only runs while the background positively says no live game is on screen.
  async refresh() {
    let lock = null;
    try {
      lock = await Promise.race([
        chrome.runtime.sendMessage({ type: "get-lock" }),
        new Promise((resolve) => setTimeout(() => resolve(null), ANSWER_MS)),
      ]);
    } catch {
      lock = null;
    }
    if (lock && typeof lock.locked === "boolean" && Array.isArray(lock.tabs)) this.set(lock);
    else this.set({ locked: true, tabs: [], error: true });
    return this.lock;
  }

  set(lock) {
    if (!lock || typeof lock.locked !== "boolean") return;
    const before = this.lock;
    this.lock = lock;
    if (before.pending || before.locked !== lock.locked || JSON.stringify(before.tabs) !== JSON.stringify(lock.tabs)) {
      for (const fn of this.listeners) fn(lock);
    }
  }

  get locked() {
    return this.lock.locked;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Resolves once unlocked; rejects if the signal aborts first.
  async waitUnlocked(signal) {
    await this.ready;
    if (!this.lock.locked) return;
    await new Promise((resolve, reject) => {
      const off = this.onChange((lock) => {
        if (!lock.locked) {
          off();
          resolve();
        }
      });
      if (signal) {
        if (signal.aborted) {
          off();
          reject(signal.reason);
          return;
        }
        signal.addEventListener("abort", () => {
          off();
          reject(signal.reason);
        }, { once: true });
      }
    });
  }
}
