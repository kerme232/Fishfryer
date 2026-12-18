// A small stand-in for Cloudflare Pages, for the tests. It serves website/ the way Pages does:
// the headers in _headers, the rules in _redirects, pages without ".html", and the server part
// in functions/ (file-based routes, as Pages Functions), with functions/_middleware.js in front
// of the paths website/_routes.json includes.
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

// Which paths run functions, from _routes.json. Without the file every path does, as when Pages
// writes the file itself for a functions/_middleware.js.
function readRoutes(file) {
  if (!fs.existsSync(file)) return () => true;
  const { include = [], exclude = [] } = JSON.parse(fs.readFileSync(file, "utf8"));
  const inc = include.map(pattern), exc = exclude.map(pattern);
  return (p) => inc.some((re) => re.test(p)) && !exc.some((re) => re.test(p));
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

const load = (file) => import(pathToFileURL(file).href + `?t=${fs.statSync(file).mtimeMs}`);

function requestOf(req, body, url) {
  return new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
}

async function runFunction(found, req, body, env, url) {
  const mod = await load(found.file);
  const method = req.method[0] + req.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${method}`] || mod.onRequest;
  if (!handler) return new Response("Method Not Allowed", { status: 405 });
  return handler({ request: requestOf(req, body, url), env, params: found.params, data: {}, waitUntil() {}, next: () => new Response("Not Found", { status: 404 }) });
}

export async function startSite({ root = WEBSITE, functions = FUNCTIONS, env = {}, port = 0 } = {}) {
  const headerBlocks = readHeaders(path.join(root, "_headers"));
  const redirects = readRedirects(path.join(root, "_redirects"));
  const routed = readRoutes(path.join(root, "_routes.json"));
  const middleware = functions && path.join(functions, "_middleware.js");
  let base = "";

  // The answer without the middleware: the server part for /api/, else the rules in _redirects,
  // else a file. Like Cloudflare Pages, _headers applies to files only, not to what functions answer.
  async function answer(req, body, url) {
    let urlPath = url.pathname;
    const reply = (status, headers, data) => {
      const h = new Headers(Object.fromEntries(headersFor(headerBlocks, urlPath)));
      for (const [k, v] of Object.entries(headers)) h.set(k, v);
      return new Response(data, { status, headers: h });
    };
    if (functions && urlPath.startsWith("/api/") && routed(urlPath)) {
      const found = findFunction(functions, urlPath);
      if (found) return runFunction(found, req, body, env, url);
    }
    const rule = redirects.find((r) => r.from === urlPath);
    if (rule && rule.status === 200) urlPath = rule.to;
    else if (rule) return reply(rule.status, { location: rule.to }, "");
    const found = resolveStatic(root, urlPath);
    if (!found) return reply(404, { "content-type": "text/plain" }, "Not Found");
    if (found.redirect) return reply(308, { location: found.redirect }, "");
    const type = TYPES[path.extname(found.file)] || "application/octet-stream";
    return reply(200, { "content-type": type }, fs.readFileSync(found.file));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      // The address the visitor asked for, which Pages hands to functions as request.url.
      const url = new URL(req.url, req.headers.host ? `http://${req.headers.host}` : base);
      const next = () => answer(req, body, url);
      const r = middleware && fs.existsSync(middleware) && routed(url.pathname)
        ? await (await load(middleware)).onRequest({ request: requestOf(req, body, url), env, params: {}, data: {}, waitUntil() {}, next })
        : await next();
      const headers = {};
      r.headers.forEach((v, k) => { headers[k] = k === "set-cookie" ? r.headers.getSetCookie() : v; });
      res.writeHead(r.status, headers);
      res.end(req.method === "HEAD" ? undefined : Buffer.from(await r.arrayBuffer()));
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(err && err.stack || err));
    }
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: base, close: () => new Promise((ok) => server.close(ok)) };
}
