// The toolbar icon shows whether FishFryer is locked: full colour normally, a dimmed grey
// copy with a small padlock while a live game is on screen in any tab. There's no badge on
// top. The tooltip says the same in words.
//
// Each state comes in 16 and 32 px. Chrome shows the 16 px image pixel for pixel on screens
// at 100%, the 32 px one at 200%, and shrinks the 32 px one at 125% to 175%. We checked its
// toolbar: it never uses other sizes, so we ship none. With a single image Chrome would
// resize it at 100% or 200% too, and the padlock would blur. Paths start with "/" so they're
// read from the extension's root, not the service worker's folder.
// scripts/build-icons.js makes the images.

export const ICONS = {
  active: { 16: "/icons/icon-active.png", 32: "/icons/icon-active@2x.png" },
  locked: { 16: "/icons/icon-locked.png", 32: "/icons/icon-locked@2x.png" },
};

export const TITLES = {
  active: "FishFryer",
  locked: "FishFryer is locked while a live game is on screen",
};

export const iconFor = (lock) => (lock && lock.locked ? "locked" : "active");

// Returns show(state). Chrome loads a setIcon call's images before swapping them, so two
// calls close together could finish in either order and leave the wrong icon up. show()
// sends one call at a time and always ends on the last state asked for. It skips a state
// that's already showing (a restarted worker sends it once more, which is harmless). If a
// call fails, the next show() tries again. onShown(state) runs each time Chrome takes a new
// icon, and onError(err, state) when Chrome refuses something.
// show() never throws: it runs while the lock is being worked out, and an icon must never
// get in the way of that.
export function toolbarSwitcher(action, { onShown = () => {}, onError = () => {} } = {}) {
  let wanted = null;
  let shown = null;
  let titled = null;
  let busy = false;

  const report = (err, state) => {
    try {
      onError(err, state);
    } catch {}
  };

  async function run() {
    busy = true;
    try {
      while (wanted !== shown) {
        const state = wanted;
        try {
          await action.setIcon({ path: ICONS[state] });
        } catch (err) {
          shown = null;
          report(err, state);
          if (wanted === state) return; // no retry loop: the next show() tries again
          continue;
        }
        shown = state;
        try {
          Promise.resolve(onShown(state)).catch(() => {});
        } catch {}
      }
    } finally {
      busy = false;
    }
  }

  return function show(state) {
    if (!Object.hasOwn(ICONS, state)) {
      report(new Error(`unknown toolbar state: ${state}`), state);
      return;
    }
    if (state !== titled) {
      titled = state;
      const retitle = () => {
        if (titled === state) titled = null; // try again next time
      };
      try {
        Promise.resolve(action.setTitle({ title: TITLES[state] })).catch(retitle);
      } catch (err) {
        retitle();
        report(err, state);
      }
    }
    wanted = state;
    if (!busy) run();
  };
}
