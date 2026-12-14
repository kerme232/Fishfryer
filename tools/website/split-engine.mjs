// Splits the engine file into parts small enough for Cloudflare Pages (25 MiB a file) and
// copies the engine script next to them, under website/app/engine/. The worker there joins
// the parts back into the same file. Checks the file against the hash in
// website/app/engine/NOTICE.txt before splitting, and checks the parts join back to it.
// npm run vendor runs this after npm install.
//   node tools/website/split-engine.mjs [path to stockfish-19-single.wasm]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = path.resolve(process.argv[2] || path.join(root, "node_modules/stockfish/bin/stockfish-19-single.wasm"));
const out = path.join(root, "website/app/engine");
const SHA = "991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740";
const LIMIT = 25 * 1024 * 1024;
const PARTS = 4;

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const data = fs.readFileSync(src);
if (sha(data) !== SHA) throw new Error(`${src} is not the engine file this site expects`);

const size = Math.ceil(data.length / PARTS);
if (size >= LIMIT) throw new Error(`parts of ${size} bytes are over the limit`);
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/^stockfish-19\.\d+$/.test(f)) fs.rmSync(path.join(out, f));
const parts = [];
for (let i = 0; i < PARTS; i++) {
  const part = data.subarray(i * size, Math.min(data.length, (i + 1) * size));
  const name = `stockfish-19.${i + 1}`;
  fs.writeFileSync(path.join(out, name), part);
  parts.push(part);
  console.log(`${name}  ${part.length} bytes`);
}
if (sha(Buffer.concat(parts)) !== SHA) throw new Error("the parts don't join back into the engine file");
fs.copyFileSync(path.join(path.dirname(src), "stockfish-19-single.js"), path.join(out, "stockfish-19-single.js"));
console.log(`joined: ${data.length} bytes, sha256 ${SHA}`);
