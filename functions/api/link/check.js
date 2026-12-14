// POST /api/link/check: the second step. If the code from /api/link/start is in the Location
// field of the account's profile, the account is linked on this computer for 30 days. If it
// isn't there yet the answer is { username: null, code, message }: chess.com can take a few
// minutes to show a change, so that's an ordinary answer too.
import { secretOf, seal, unseal, cookiesOf, cookie, clearCookie, json, fail, sameOrigin,
  LINK_COOKIE, SESSION_COOKIE, SESSION_SECONDS, NOT_SET_UP } from "../../../server/session.js";
import { profile, ChessComError } from "../../../server/chesscom.js";

export async function onRequestPost({ request, env }) {
  const secret = secretOf(env);
  if (!secret) return fail(503, NOT_SET_UP);
  if (!sameOrigin(request)) return fail(403, "This request has to come from fishfryer.org.");
  const link = await unseal(cookiesOf(request)[LINK_COOKIE], secret);
  if (!link || link.k !== "link") return fail(400, "That code has run out. Start again to get a new one.");
  let p;
  try {
    p = await profile(link.u);
  } catch (err) {
    if (err instanceof ChessComError) return fail(err.status, err.message);
    throw err;
  }
  const location = String(p && p.location || "").toUpperCase();
  if (!location.includes(link.code)) {
    return json({ username: null, code: link.code, message: `${link.code} isn't on ${link.u}'s profile yet. chess.com can take a few minutes to show a change: try again shortly.` });
  }
  const token = await seal({ k: "session", u: link.u, exp: Date.now() + SESSION_SECONDS * 1000 }, secret);
  return json({ username: link.u }, 200, [cookie(SESSION_COOKIE, token, SESSION_SECONDS), clearCookie(LINK_COOKIE)]);
}
