// Starts Stockfish in this worker. Its engine file is about 95 MB and Cloudflare Pages serves
// files of up to 25 MiB, so the file is stored in four parts (tools/website/split-engine.mjs).
// When Stockfish asks for its file we fetch the parts and hand them over as one, in order, as
// they arrive. Stockfish itself is unchanged (stockfish-19-single.js, see NOTICE.txt).
"use strict";

const PARTS = ["stockfish-19.1", "stockfish-19.2", "stockfish-19.3", "stockfish-19.4"];
const SIZE = 99169054;
const fetchFile = self.fetch.bind(self);

// The page hears how much has arrived as "ff-load <bytes> <total>" lines, about every
// megabyte. Stockfish's own lines never start that way.
const STEP = 1 << 20;

function joined() {
  const responses = PARTS.map((name) => fetchFile(new URL(name, self.location.href), { credentials: "same-origin" }));
  let next = 0;
  let reader = null;
  let loaded = 0;
  let told = 0;
  const body = new ReadableStream({
    async pull(out) {
      for (;;) {
        if (!reader) {
          if (next === PARTS.length) {
            self.postMessage(`ff-load ${loaded} ${SIZE}`);
            return out.close();
          }
          const res = await responses[next++];
          if (!res.ok) throw new Error(`HTTP ${res.status} for ${PARTS[next - 1]}`);
          reader = res.body.getReader();
        }
        const { done, value } = await reader.read();
        if (!done) {
          loaded += value.byteLength;
          if (loaded - told >= STEP) {
            told = loaded;
            self.postMessage(`ff-load ${loaded} ${SIZE}`);
          }
          return out.enqueue(value);
        }
        reader = null;
      }
    },
  });
  return Promise.resolve(new Response(body, { headers: { "Content-Type": "application/wasm", "Content-Length": String(SIZE) } }));
}

// Stockfish asks for its engine file under this worker's name. Every other request goes out as usual.
self.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return /\.wasm$/.test(new URL(url, self.location.href).pathname) ? joined() : fetchFile(input, init);
};

importScripts("stockfish-19-single.js");
