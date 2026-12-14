// POST /api/logout: unlinks the account on this computer.
import { json, fail, sameOrigin, clearCookie, SESSION_COOKIE, LINK_COOKIE } from "../../server/session.js";

export async function onRequestPost({ request }) {
  if (!sameOrigin(request)) return fail(403, "This request has to come from fishfryer.org.");
  return json({ ok: true }, 200, [clearCookie(SESSION_COOKIE), clearCookie(LINK_COOKIE)]);
}
