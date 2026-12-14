// POST /api/link/start { username }: the first step of linking a chess.com account. Answers
// with a code to put in the Location field of that account's profile, for 30 minutes.
import { secretOf, seal, cookie, json, fail, sameOrigin, LINK_COOKIE, LINK_SECONDS, NOT_SET_UP } from "../../../server/session.js";
import { profile, validUsername, ChessComError } from "../../../server/chesscom.js";

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I

export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "FF-" + [...bytes].map((b) => LETTERS[b % LETTERS.length]).join("");
}

export async function onRequestPost({ request, env }) {
  const secret = secretOf(env);
  if (!secret) return fail(503, NOT_SET_UP);
  if (!sameOrigin(request)) return fail(403, "This request has to come from fishfryer.org.");
  let body = {};
  try { body = await request.json(); } catch { /* answered below */ }
  const name = String(body && body.username || "").trim();
  if (!validUsername(name)) return fail(400, "That isn't a chess.com username: 2 to 30 letters, digits, _ or -.");
  let p;
  try {
    p = await profile(name);
  } catch (err) {
    if (err instanceof ChessComError) return fail(err.status, err.message);
    throw err;
  }
  if (!p || !p.username) return fail(404, `There's no chess.com account called ${name}.`);
  const code = newCode();
  const token = await seal({ k: "link", u: String(p.username), code, exp: Date.now() + LINK_SECONDS * 1000 }, secret);
  return json({ username: String(p.username), code, minutes: LINK_SECONDS / 60 }, 200, [cookie(LINK_COOKIE, token, LINK_SECONDS)]);
}
