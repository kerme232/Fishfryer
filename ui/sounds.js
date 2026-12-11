// Board sounds for replaying finished games. They are made on the spot with the Web Audio
// API (FishFryer ships no sound files): a wooden knock for a move, a sharper double knock for
// a capture, two knocks for castling, a knock with a bright ping for check, a knock with two
// rising notes for a promotion, and a soft two-note chime when the game is over.
//
// Each sound is computed once, as samples, the first time a sound plays. A sound that comes
// less than 45 ms after the last one is skipped, so holding an arrow key doesn't pile up.

export const SOUNDS = ["move", "capture", "castle", "check", "promote", "end"];

// The sound for a played move, from its SAN: check first (it matters most), then castling,
// promotion, capture, and an ordinary move.
export function soundOf(san) {
  const s = String(san || "");
  if (/[+#]$/.test(s)) return "check";
  if (/^O-O/.test(s)) return "castle";
  if (/=/.test(s)) return "promote";
  if (/x/.test(s)) return "capture";
  return "move";
}

// Small seeded generator: the same noise every time, so every knock sounds the same.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A piece set down on a wooden board: a short click of noise and a few damped resonances of
// a small wooden body, from a low thump to a bright tick. pitch scales every resonance;
// bright scales the upper ones and the click.
function knock(out, sr, at, { pitch = 1, bright = 1, level = 1, seed = 1 } = {}) {
  const modes = [
    [95, 0.3, 0.045], // the board under it
    [210, 0.45, 0.032],
    [620, 0.9, 0.02], // the "tock"
    [1320, 0.8 * bright, 0.012],
    [2650, 0.4 * bright, 0.006],
    [4200, 0.15 * bright, 0.003],
  ].map(([f, a, tau]) => [f * pitch, a, tau]);
  const start = Math.floor(at * sr);
  const len = Math.min(out.length - start, Math.floor(0.14 * sr));
  const rnd = mulberry32(seed);
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0;
    for (const [f, a, tau] of modes) v += a * Math.exp(-t / tau) * Math.sin(2 * Math.PI * f * t);
    const n = rnd() * 2 - 1;
    hp = 0.55 * (hp + n - prev); // a one-pole high-pass: the click is all edge, no rumble
    prev = n;
    v += 0.6 * bright * hp * Math.exp(-t / 0.0022);
    out[start + i] += level * Math.min(1, t / 0.0006) * v; // a 0.6 ms attack, so it doesn't pop
  }
}

// A plain decaying tone with a couple of overtones (for the check ping, promotion and the end).
function tone(out, sr, at, { freq, level = 0.3, decay = 0.15, attack = 0.004, overtones = [[2, 0.25], [3, 0.08]] }) {
  const start = Math.floor(at * sr);
  const len = Math.min(out.length - start, Math.floor((decay * 6 + attack) * sr));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const env = Math.min(1, t / attack) * Math.exp(-t / decay);
    let v = Math.sin(2 * Math.PI * freq * t);
    for (const [k, a] of overtones) v += a * Math.sin(2 * Math.PI * freq * k * t);
    out[start + i] += level * env * v;
  }
}

const RECIPES = {
  move: { seconds: 0.16, make: (o, sr) => knock(o, sr, 0, { seed: 11 }) },
  capture: {
    seconds: 0.2,
    make: (o, sr) => {
      knock(o, sr, 0, { pitch: 1.12, bright: 1.6, level: 1.1, seed: 21 });
      knock(o, sr, 0.026, { pitch: 0.92, bright: 1.25, level: 0.75, seed: 22 }); // the taken piece knocked aside
    },
  },
  castle: {
    seconds: 0.25,
    make: (o, sr) => {
      knock(o, sr, 0, { seed: 31 });
      knock(o, sr, 0.09, { pitch: 0.93, level: 0.85, seed: 32 });
    },
  },
  check: {
    seconds: 0.5,
    make: (o, sr) => {
      knock(o, sr, 0, { pitch: 1.05, bright: 1.3, seed: 41 });
      tone(o, sr, 0.012, { freq: 1318.5, level: 0.3, decay: 0.09 }); // E6
    },
  },
  promote: {
    seconds: 0.55,
    make: (o, sr) => {
      knock(o, sr, 0, { seed: 51 });
      tone(o, sr, 0.03, { freq: 880, level: 0.22, decay: 0.07 }); // A5
      tone(o, sr, 0.1, { freq: 1318.5, level: 0.24, decay: 0.1 }); // E6
    },
  },
  end: {
    seconds: 1.7,
    make: (o, sr) => {
      tone(o, sr, 0, { freq: 523.25, level: 0.3, decay: 0.28, attack: 0.008 }); // C5
      tone(o, sr, 0.13, { freq: 783.99, level: 0.26, decay: 0.32, attack: 0.008 }); // G5
    },
  },
};

// The samples of one sound, peaking at 0.9.
export function render(kind, sampleRate) {
  const r = RECIPES[kind];
  const out = new Float32Array(Math.ceil(r.seconds * sampleRate));
  r.make(out, sampleRate);
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] *= 0.9 / peak;
  // Fade out the last 10 ms, so nothing ends in a click.
  const fade = Math.min(out.length, Math.floor(0.01 * sampleRate));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

const LEVEL = { move: 0.55, capture: 0.6, castle: 0.55, check: 0.6, promote: 0.55, end: 0.5 };

export class Sounds {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.buffers = null;
    this.lastAt = 0;
  }

  // Every sound that plays is also announced as a "fishfryer:sound" event (detail: { kind }),
  // which the tests listen for.
  play(kind, { volume = 1 } = {}) {
    if (!this.enabled || !RECIPES[kind]) return;
    const now = performance.now();
    if (kind !== "end" && now - this.lastAt < 45) return;
    this.lastAt = now;
    document.dispatchEvent(new CustomEvent("fishfryer:sound", { detail: { kind } }));
    const ctx = this.context();
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers[kind];
    if (kind !== "end") src.playbackRate.value = 0.97 + Math.random() * 0.06; // no two knocks quite alike
    const gain = ctx.createGain();
    gain.gain.value = LEVEL[kind] * volume;
    src.connect(gain).connect(ctx.destination);
    src.start();
  }

  context() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.buffers = {};
        for (const kind of SOUNDS) {
          const data = render(kind, this.ctx.sampleRate);
          const buf = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
          buf.copyToChannel(data, 0);
          this.buffers[kind] = buf;
        }
      }
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return this.ctx;
    } catch {
      return null; // no audio here: stay silent
    }
  }

  // The killswitch: nothing more plays until the next move after it lifts.
  silence() {
    if (this.ctx && this.ctx.state === "running") this.ctx.suspend().catch(() => {});
  }
}
