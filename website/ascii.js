// The moving backgrounds: fields of characters that roll like oil in a fryer. Every
// <canvas data-field> gets one, in the canvas's own CSS colour, its characters 8 to 12 pixels
// high depending on its width. A field moves only while it's on screen and the page is in view,
// and stands still for anyone who asks for less motion. Without this script the canvases stay
// empty and the pages look the same otherwise.
(() => {
  const RAMP = " .:-=+*#%@";
  const FPS = 14;
  const fields = [...document.querySelectorAll("canvas[data-field]")];
  if (!fields.length) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  // Each shape gives a value from 0 to 1 for a point (x, y in CSS pixels, h the field's height)
  // at time t in seconds: rolling contours that thicken towards the bottom.
  const SHAPES = {
    oil(x, y, h, t) {
      const fade = Math.min(1, Math.max(0, (y / h - 0.12) / 0.8));
      if (fade <= 0) return 0;
      const roll = 1.6 * Math.sin(x * 0.0042 + t * 0.3) + 0.8 * Math.sin(x * 0.011 - t * 0.45 + y * 0.004);
      const band = 0.5 + 0.5 * Math.sin(y * 0.06 + roll);
      const fine = 0.5 + 0.5 * Math.sin(x * 0.029 - y * 0.017 + t * 0.8);
      return fade * (band ** 5 * (0.55 + 0.3 * fine) + 0.1 * fade * fine * band);
    },
  };

  const make = (canvas) => {
    const f = { canvas, ctx: canvas.getContext("2d"), shape: SHAPES[canvas.dataset.field] || SHAPES.oil, seen: false };
    f.measure = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      f.w = r.width; f.h = r.height; f.dpr = dpr;
      f.px = Math.max(8, Math.min(12, f.w / 100));
      f.cw = f.px * 0.6; f.ch = f.px * 1.1;
      f.cols = Math.ceil(f.w / f.cw); f.rows = Math.ceil(f.h / f.ch);
      canvas.width = Math.round(f.w * dpr); canvas.height = Math.round(f.h * dpr);
      // One picture of every character, drawn once, then copied into place each frame
      const gw = Math.ceil(f.cw * dpr), gh = Math.ceil(f.ch * dpr);
      const atlas = document.createElement("canvas");
      atlas.width = gw * RAMP.length; atlas.height = gh;
      const a = atlas.getContext("2d");
      a.font = `${f.px * dpr}px "Geist Mono", ui-monospace, monospace`;
      a.fillStyle = getComputedStyle(canvas).color;
      a.textBaseline = "middle";
      for (let i = 1; i < RAMP.length; i++) a.fillText(RAMP[i], i * gw, gh / 2);
      f.atlas = atlas; f.gw = gw; f.gh = gh;
    };
    f.draw = (t) => {
      const { ctx, cols, rows, cw, ch, dpr, gw, gh, atlas, h } = f;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (let r = 0; r < rows; r++) {
        const y = (r + 0.5) * ch;
        for (let c = 0; c < cols; c++) {
          const v = f.shape((c + 0.5) * cw, y, h, t);
          const i = Math.min(RAMP.length - 1, Math.floor(v * RAMP.length));
          if (i > 0) ctx.drawImage(atlas, i * gw, 0, gw, gh, Math.round(c * cw * dpr), Math.round(r * ch * dpr), gw, gh);
        }
      }
    };
    return f;
  };

  const all = fields.map(make);
  for (const f of all) f.measure();
  const start = performance.now();
  let last = 0, raf = 0;
  const T0 = 40; // where a still field stands
  const now = () => T0 + (performance.now() - start) / 1000;

  const tick = (ms) => {
    raf = 0;
    if (ms - last >= 1000 / FPS) {
      last = ms;
      for (const f of all) if (f.seen) f.draw(now());
    }
    loop();
  };
  const loop = () => {
    if (raf || still.matches || document.hidden || !all.some((f) => f.seen)) return;
    raf = requestAnimationFrame(tick);
  };
  const redraw = () => { for (const f of all) { f.measure(); f.draw(still.matches ? T0 : now()); } };

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const f = all.find((x) => x.canvas === e.target);
      if (f) f.seen = e.isIntersecting;
    }
    loop();
  }, { rootMargin: "100px" });
  for (const f of all) io.observe(f.canvas);

  let resizing = 0;
  const ro = new ResizeObserver(() => { clearTimeout(resizing); resizing = setTimeout(redraw, 120); });
  for (const f of all) ro.observe(f.canvas);
  document.addEventListener("visibilitychange", loop);
  still.addEventListener("change", () => { redraw(); loop(); });
  // The characters are in Geist Mono; draw again once it has loaded, in case it came late.
  (document.fonts ? document.fonts.load('12px "Geist Mono"') : Promise.resolve()).then(redraw, redraw);
})();
