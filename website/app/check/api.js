// The check page's side of the server part (functions/api/ at the top of the repository).
// Every answer is JSON. When something goes wrong the server says why in plain words, and
// ApiError carries those words, the status and the rest of the answer.

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function call(path, { method = "GET", body } = {}) {
  const init = { method, headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store" };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("FishFryer's server can't be reached. Check your connection and try again.", 0);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // answered below
  }
  if (!res.ok) throw new ApiError((data && data.error) || `Something went wrong (${res.status}). Try again in a minute.`, res.status, data);
  if (!data) throw new ApiError("FishFryer's server sent something this page can't read. Try again in a minute.", res.status);
  return data;
}

// { username } of the linked account, null when none is. 503: signing in isn't set up.
export const me = () => call("/api/me");
// { username, code, minutes }: the code to put on the profile.
export const startLink = (username) => call("/api/link/start", { method: "POST", body: { username } });
// { username } once the code is on the profile; { username: null, code, message } while it
// isn't there yet. 400: the code ran out.
export const checkLink = () => call("/api/link/check", { method: "POST" });
export const logout = () => call("/api/logout", { method: "POST" });
// { username, months: ["2026-12", ...] }, newest first.
export const months = () => call("/api/months");
// { username, month, games: [...] }: chess.com's own fields, newest first.
export const games = (month) => call(`/api/games/${encodeURIComponent(month)}`);
// { titles: { "<lowercase name>": "GM", ... } }
export const titles = (names) => call(`/api/titles?names=${names.map(encodeURIComponent).join(",")}`);
