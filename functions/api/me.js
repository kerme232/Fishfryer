// GET /api/me: the linked chess.com account, if any.
import { userOf, secretOf, json, fail, NOT_SET_UP, NOT_LINKED } from "../../server/session.js";

export async function onRequestGet({ request, env }) {
  if (!secretOf(env)) return fail(503, NOT_SET_UP);
  const user = await userOf(request, env);
  return user ? json({ username: user }) : fail(401, NOT_LINKED);
}
