// GET /api/me: the linked chess.com account, or { username: null } when none is linked. Not
// being linked is an ordinary answer here, not an error.
import { userOf, secretOf, json, notSetUp } from "../../server/session.js";

export async function onRequestGet({ request, env }) {
  if (!secretOf(env)) return notSetUp(env);
  return json({ username: await userOf(request, env) });
}
