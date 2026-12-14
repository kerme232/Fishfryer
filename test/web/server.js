// A small stand-in for Cloudflare Pages, for the tests. It serves website/ the way Pages does:
// the headers in _headers, the rules in _redirects, pages without ".html", and the server part
// in functions/ (file-based routes, as Pages Functions).
//
//   const site = await startSite({ env: { ... } });  ...  await site.close();

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WEBSITE = path.join(ROOT, "website");
export const FUNCTIONS = path.join(ROOT, "functions");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
};

const pattern = (p) => new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");

function readHeaders(file) {
  const blocks = [];
  if (!fs.existsSync(file)) return blocks;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { blocks.push({ match: pattern(line.trim()), rules: [] }); continue; }
    const t = line.trim();
    const block = blocks[blocks.length - 1];
    if (t.startsWith("!")) block.rules.push({ detach: t.slice(1).trim().toLowerCase() });
    else { const i = t.indexOf(":"); block.rules.push({ name: t.slice(0, i).trim().toLowerCase(), value: t.slice(i + 1).trim() }); }
  }
  return blocks;
}

function readRedirects(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .map((l) => { const [from, to, status = "302"] = l.split(/\s+/); return { from, to, status: Number(status) }; });
}

function headersFor(blocks, urlPath) {
  const out = new Map();
  for (const b of blocks) {
    if (!b.match.test(urlPath)) continue;
    for (const r of b.rules) {
      if (r.detach) out.delete(r.detach);
      else out.set(r.name, out.has(r.name) ? `${out.get(r.name)}, ${r.value}` : r.value);
    }
  }
  return out;
}

// "/docs/statistics" -> docs/statistics.html; "/docs/" -> docs/index.html. Returns
// { file } to serve, { redirect } for the ".html" and missing-slash forms, or null.
function resolveStatic(root, urlPath) {
  const rel = decodeURIComponent(urlPath);
  if (rel.includes("..")) return null;
  const abs = path.join(root, rel);
  if (rel.endsWith("/index.html")) return { redirect: rel.slice(0, -"index.html".length) };
  if (rel.endsWith(".html")) return { redirect: rel.slice(0, -5) };
  if (rel.endsWith("/")) return fs.existsSync(path.join(abs, "index.html")) ? { file: path.join(abs, "index.html") } : null;
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return { file: abs };
  if (fs.existsSync(abs + ".html")) return { file: abs + ".html" };
  if (fs.existsSync(path.join(abs, "index.html"))) return { redirect: rel + "/" };
  return null;
}

// functions/api/games.js serves /api/games; functions/api/[name].js serves /api/<anything>.
function findFunction(dir, urlPath) {
  const parts = urlPath.split("/").filter(Boolean);
  const walk = (d, i, params) => {
    if (i === parts.length - 1) {
      const exact = path.join(d, parts[i] + ".js");
      if (fs.existsSync(exact)) return { file: exact, params };
      const dyn = fs.existsSync(d) && fs.readdirSync(d).find((f) => /^\[\w+\]\.js$/.test(f));
      if (dyn) return { file: path.join(d, dyn), params: { ...params, [dyn.slice(1, -4)]: decodeURIComponent(parts[i]) } };
      return null;
    }
    const sub = path.join(d, parts[i]);
    if (fs.existsSync(sub) && fs.statSync(sub).isDirectory()) return walk(sub, i + 1, params);
    const dynDir = fs.existsSync(d) && fs.readdirSync(d).find((f) => /^\[\w+\]$/.test(f) && fs.statSync(path.join(d, f)).isDirectory());
    if (dynDir) return walk(path.join(d, dynDir), i + 1, { ...params, [dynDir.slice(1, -1)]: decodeURIComponent(parts[i]) });
    return null;
  };
  return parts.length ? walk(dir, 0, {}) : null;
}

async function runFunction(found, req, body, env, base) {
  const mod = await import(pathToFileURL(found.file).href + `?t=${fs.statSync(found.file).mtimeMs}`);
  const method = req.method[0] + req.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${method}`] || mod.onRequest;
  if (!handler) return new Response("Method Not Allowed", { status: 405 });
  const request = new Request(new URL(req.url, base), {
    method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
  return handler({ request, env, params: found.params, data: {}, waitUntil() {}, next: () => new Response("Not Found", { status: 404 }) });
}

export async function startSite({ root = WEBSITE, functions = FUNCTIONS, env = {}, port = 0 } = {}) {
  const headerBlocks = readHeaders(path.join(root, "_headers"));
  const redirects = readRedirects(path.join(root, "_redirects"));
  let base = "";
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let urlPath = new URL(req.url, base).pathname;
      // Like Cloudflare Pages, _headers applies to files only, not to what functions answer.
      const send = (status, headers, data, fromFunction = false) => {
        const h = fromFunction ? {} : Object.fromEntries(headersFor(headerBlocks, urlPath));
        res.writeHead(status, { ...h, ...headers });
        res.end(req.method === "HEAD" ? undefined : data);
      };
      if (functions && urlPath.startsWith("/api/")) {
        const found = findFunction(functions, urlPath);
        if (found) {
          const r = await runFunction(found, req, chunks.length ? Buffer.concat(chunks) : undefined, env, base);
          const headers = {};
          r.headers.forEach((v, k) => { headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v; });
          return send(r.status, headers, Buffer.from(await r.arrayBuffer()), true);
        }
      }
      const rule = redirects.find((r) => r.from === urlPath);
      if (rule && rule.status === 200) urlPath = rule.to;
      else if (rule) return send(rule.status, { location: rule.to }, "");
      const found = resolveStatic(root, urlPath);
      if (!found) return send(404, { "content-type": "text/plain" }, "Not Found");
      if (found.redirect) return send(308, { location: found.redirect }, "");
      const type = TYPES[path.extname(found.file)] || "application/octet-stream";
      send(200, { "content-type": type }, fs.readFileSync(found.file));
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(err && err.stack || err));
    }
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: base, close: () => new Promise((ok) => server.close(ok)) };
}
