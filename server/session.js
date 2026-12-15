// Sign-in for the check page, without a database. A cookie holds the chess.com username and
// when it stops counting, signed with SESSION_SECRET (a Cloudflare secret) so nobody can make
// one up or change it. Two kinds:
//   session  the linked account, for 30 days;
//   link     a linking in progress: the username and the code to put on its profile, 30 minutes.
// The cookies are HttpOnly (pages' scripts can't read them), Secure, and SameSite=Lax.

export const SESSION_COOKIE = "__Host-ff_session";
export const LINK_COOKIE = "__Host-ff_link";
export const SESSION_SECONDS = 30 * 24 * 3600;
export const LINK_SECONDS = 30 * 60;

const te = new TextEncoder();
const td = new TextDecoder();

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

const keyOf = (secret) => crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export const SECRET_MIN = 32;

// Why this copy of the site can't sign anything, or null when it can: "missing" (no
// SESSION_SECRET), "short" (fewer than SECRET_MIN characters) or "name" (a variable whose
// name is SESSION_SECRET with a space or a different case). Never says anything about the value.
export function secretProblem(env) {
  const s = env && env.SESSION_SECRET;
  if (typeof s === "string" && s.length > 0) return s.length >= SECRET_MIN ? null : "short";
  const near = env && Object.keys(env).some((k) => k !== "SESSION_SECRET" && k.trim().toUpperCase() === "SESSION_SECRET");
  return near ? "name" : "missing";
}

// The secret, or null when this copy of the site has none (sign-in is then off).
export function secretOf(env) {
  return secretProblem(env) ? null : env.SESSION_SECRET;
}

export async function seal(data, secret) {
  const body = b64url(te.encode(JSON.stringify(data)));
  const sig = b64url(await crypto.subtle.sign("HMAC", await keyOf(secret), te.encode(body)));
  return `${body}.${sig}`;
}

// The data in a token we signed, or null if it's missing, changed, made up or out of date.
export async function unseal(token, secret, now = Date.now()) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await keyOf(secret), unb64url(sig), te.encode(body)))) return null;
    const data = JSON.parse(td.decode(unb64url(body)));
    return data && typeof data.exp === "number" && data.exp > now ? data : null;
  } catch {
    return null;
  }
}

export function cookiesOf(request) {
  const out = {};
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function cookie(name, value, maxAge) {
  return `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export const clearCookie = (name) => cookie(name, "", 0);

export function json(data, status = 200, cookies = []) {
  // _headers doesn't reach these answers on Cloudflare, so they carry their own.
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify(data), { status, headers });
}

export const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

// Requests that change something must come from a page of this site.
export function sameOrigin(request) {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

// The linked chess.com username, or null.
export async function userOf(request, env) {
  const secret = secretOf(env);
  if (!secret) return null;
  const data = await unseal(cookiesOf(request)[SESSION_COOKIE], secret);
  return data && data.k === "session" && typeof data.u === "string" ? data.u : null;
}

export const NOT_SET_UP = "Signing in isn't set up on this copy of the site yet.";
export const NOT_LINKED = "Link your chess.com account first.";

// The 503 answer of a copy of the site without a usable secret, with the reason for its owner.
export const notSetUp = (env) => fail(503, NOT_SET_UP, { reason: secretProblem(env) });

// Runs handler(user) for a linked account; answers 503 or 401 otherwise.
export async function withUser(request, env, handler) {
  if (!secretOf(env)) return notSetUp(env);
  const user = await userOf(request, env);
  return user ? handler(user) : fail(401, NOT_LINKED);
}
