// GET /api/months: the months in which the linked account has games, newest first.
import { withUser, json, fail } from "../../server/session.js";
import { months, ChessComError } from "../../server/chesscom.js";

export function onRequestGet({ request, env }) {
  return withUser(request, env, async (user) => {
    try {
      return json({ username: user, months: await months(user) });
    } catch (err) {
      if (err instanceof ChessComError) return fail(err.status, err.message);
      throw err;
    }
  });
}
