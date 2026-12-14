// GET /api/games/YYYY-MM: the linked account's finished standard-chess games of that month,
// newest first. Only ever the linked account's own games.
import { withUser, json, fail } from "../../../server/session.js";
import { monthGames, checkMonth, ChessComError } from "../../../server/chesscom.js";

export function onRequestGet({ request, env, params }) {
  return withUser(request, env, async (user) => {
    const month = checkMonth(params.month);
    if (!month) return fail(400, "Ask for a month as YYYY-MM, no later than this month.");
    try {
      return json({ username: user, month: params.month, games: await monthGames(user, month) });
    } catch (err) {
      if (err instanceof ChessComError) return fail(err.status, err.message);
      throw err;
    }
  });
}
