// The toolbar icon shows whether FishFryer is locked: full colour normally, a dimmed grey
// copy with a small padlock while a live game is on screen in any tab. Nothing is drawn
// over the icon (no badge). The tooltip says the same in words.
//
// Each state comes at 16 and 32 pixels. Chrome shows the 16 px image pixel for pixel on
// screens at 100% and the 32 px one at 200%; at 125% to 175% it shrinks the 32 px one. It
// never uses other sizes (checked in its toolbar), so there are none. With only one image
// it would have to resize it at 100% or 200% too, which blurs the padlock. The paths start
// with "/" so they are read from the extension's root, not the service worker's folder.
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

// Returns show(state). Chrome loads a setIcon call's images before it swaps them, so two
// calls made close together could finish in either order and leave the wrong icon up.
// show() sends one call at a time and always ends on the state asked for last; a state
// already showing is not sent again (a restarted worker sends it once more, which is
// harmless). After a call fails, the next show() tries again. onShown(state) runs each
// time Chrome has taken a new icon; onError(err, state) when it refused one.
export function toolbarSwitcher(action, { onShown = () => {}, onError = () => {} } = {}) {
  let wanted = null;
  let shown = null;
  let titled = null;
  let busy = false;

  async function run() {
    busy = true;
    try {
      while (wanted !== shown) {
        const state = wanted;
        try {
          await action.setIcon({ path: ICONS[state] });
        } catch (err) {
          shown = null;
          onError(err, state);
          if (wanted === state) return; // no retry loop: the next show() tries again
          continue;
        }
        shown = state;
        try {
          await onShown(state);
        } catch {}
      }
    } finally {
      busy = false;
    }
  }

  return function show(state) {
    if (!ICONS[state]) throw new Error(`unknown toolbar state: ${state}`);
    if (state !== titled) {
      titled = state;
      Promise.resolve(action.setTitle({ title: TITLES[state] })).catch(() => { if (titled === state) titled = null; });
    }
    wanted = state;
    if (!busy) run();
  };
}
