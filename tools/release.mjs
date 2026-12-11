// Makes a release for GitHub:
//
//   node tools/release.mjs 1.0.0 [--days 60]
//
// 1. sets the version in manifest.json and package.json;
// 2. sets the expiry date in shared/release.js to today + days (60 unless given): copies from
//    GitHub can't update themselves, so each one stops working after it (see that file);
// 3. writes dist/fishfryer-<version>.zip: the committed extension files inside a fishfryer/
//    folder, without the tests, the tools and the build scripts. Attach it to the GitHub release.
//
// Then commit the two changed files and the release notes, and tag the commit v<version>.
// Needs a clean working tree (so the zip holds exactly what is committed) and the zip command.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));
const daysAt = args.indexOf("--days");
const days = daysAt >= 0 ? Number(args[daysAt + 1]) : 60;
if (!version || !(days >= 1 && days <= 365)) {
  console.error("Usage: node tools/release.mjs <major.minor.patch> [--days 1-365]");
  process.exit(2);
}

const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
if (git("status", "--porcelain").trim()) {
  console.error("The working tree has uncommitted changes: commit or set them aside first.");
  process.exit(1);
}

// 1. Version.
for (const file of ["manifest.json", "package.json"]) {
  const p = path.join(root, file);
  const text = fs.readFileSync(p, "utf8");
  const next = text.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`);
  if (next === text && !text.includes(`"version": "${version}"`)) throw new Error(`No version in ${file}`);
  fs.writeFileSync(p, next);
}

// 2. Expiry: local date, today + days.
const end = new Date();
end.setHours(12, 0, 0, 0);
end.setDate(end.getDate() + days);
const ymd = [end.getFullYear(), String(end.getMonth() + 1).padStart(2, "0"), String(end.getDate()).padStart(2, "0")].join("-");
const relPath = path.join(root, "shared/release.js");
const rel = fs.readFileSync(relPath, "utf8");
const relNext = rel.replace(/export const EXPIRES = "[^"]*";/, `export const EXPIRES = "${ymd}";`);
if (relNext === rel && !rel.includes(`EXPIRES = "${ymd}"`)) throw new Error("No EXPIRES line in shared/release.js");
fs.writeFileSync(relPath, relNext);

// 3. The zip: committed files only, minus what only developers need.
const LEAVE_OUT = /^(test|tools|scripts|website|node_modules|dist|\.github)\/|^(package(-lock)?\.json|\.gitignore|\.gitattributes)$/;
const files = git("ls-files", "-z").split("\0").filter((f) => f && !LEAVE_OUT.test(f));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
for (const needed of [manifest.background.service_worker, manifest.action.default_popup, "shared/release.js"]) {
  if (!files.includes(needed)) throw new Error(`The zip would miss ${needed}`);
}
const stage = fs.mkdtempSync(path.join(root, "dist-stage-"));
const dir = path.join(stage, "fishfryer");
for (const f of files) {
  fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
  fs.copyFileSync(path.join(root, f), path.join(dir, f));
}
fs.mkdirSync(path.join(root, "dist"), { recursive: true });
const zip = path.join(root, "dist", `fishfryer-${version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync("zip", ["-q", "-r", "-X", zip, "fishfryer"], { cwd: stage });
fs.rmSync(stage, { recursive: true, force: true });

const mb = (fs.statSync(zip).size / 1048576).toFixed(1);
console.log(`Version ${version}, works until ${ymd} (${days} days).`);
console.log(`${path.relative(root, zip)}: ${files.length} files, ${mb} MB.`);
console.log(`Next: commit manifest.json, package.json and shared/release.js, tag v${version}, and attach the zip to the release.`);
