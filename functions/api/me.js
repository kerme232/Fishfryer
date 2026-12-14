// GET /api/me: the linked chess.com account, or { username: null } when none is linked. Not
// being linked is an ordinary answer here, not an error.
import { userOf, secretOf, json, fail, NOT_SET_UP } from "../../server/session.js";

export async function onRequestGet({ request, env }) {
  if (!secretOf(env)) return fail(503, NOT_SET_UP);
  return json({ username: await userOf(request, env) });
}
