// Copies chess.js from node_modules into website/app/vendor, and the engine into
// website/app/engine, split in four parts (tools/website/split-engine.mjs).
//   npm install && npm run vendor

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = (...p) => path.join(root, "node_modules", ...p);

function copy(from, to, transform) {
  const data = fs.readFileSync(from);
  fs.writeFileSync(path.join(root, to), transform ? transform(data.toString()) : data);
  console.log(`${path.relative(root, from)} -> ${to}`);
}

copy(mod("chess.js", "dist", "esm", "chess.js"), "website/app/vendor/chess.js", (s) => s.replace(/^\/\/# sourceMappingURL=.*$/m, "").trimEnd() + "\n");
copy(mod("chess.js", "LICENSE"), "website/app/vendor/chess.js.LICENSE");

// The full-size engine (its neural network makes the .wasm about 95 MB). We take the
// single-threaded build so a given depth always gives the same result.
execFileSync(process.execPath, [path.join(root, "tools/website/split-engine.mjs"), mod("stockfish", "bin", "stockfish-19-single.wasm")], { stdio: "inherit" });
