// Shared by the calibration scripts.
import fs from "node:fs";
import crypto from "node:crypto";

// A game's file name in analysis-d<depth>/: no username in it.
export const idOf = (url) => crypto.createHash("sha1").update(String(url)).digest("hex").slice(0, 16);

export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}
