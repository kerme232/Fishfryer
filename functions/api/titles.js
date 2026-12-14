// GET /api/titles?names=a,b,c: which of these players hold a title (GM, IM, FM...). FishFryer
// doesn't judge titled players. At most 20 names a request.
import { withUser, json, fail } from "../../server/session.js";
import { titlesOf, validUsername, ChessComError } from "../../server/chesscom.js";

export function onRequestGet({ request, env }) {
  return withUser(request, env, async () => {
    const names = (new URL(request.url).searchParams.get("names") || "").split(",").map((n) => n.trim()).filter(Boolean);
    if (!names.length || names.length > 20 || !names.every(validUsername)) return fail(400, "Ask for 1 to 20 chess.com usernames.");
    try {
      return json({ titles: await titlesOf(names) });
    } catch (err) {
      if (err instanceof ChessComError) return fail(err.status, err.message);
      throw err;
    }
  });
}
