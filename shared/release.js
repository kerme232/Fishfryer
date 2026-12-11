// When this copy of FishFryer stops working.
//
// Copies downloaded from GitHub can't update themselves, so each release works for about two
// months: after EXPIRES, FishFryer's pages say where to get the newest version, and the engine
// and the chess.com requests refuse to start. tools/release.mjs sets the date on every release.
// Nothing is sent anywhere to check it: it is compared with this computer's clock.
// The live-game guard (content/ and background/) does not look at this and keeps working.

export const EXPIRES = "2027-02-09"; // YYYY-MM-DD, local time: stops working from this day on
export const RELEASES_URL = "https://github.com/kerme232/Fishfryer/releases";
export const WARN_DAYS = 14; // the popup mentions the date this many days before

const DAY = 86400000;

// "ok" | "warn" | "expired", with the days left (0 or less once expired) and the end date.
// A missing or malformed date never locks anyone out.
export function releaseStatus(now = new Date(), expires = EXPIRES) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expires || "");
  if (!m) return { state: "ok", daysLeft: Infinity, end: null };
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (end.getMonth() !== Number(m[2]) - 1) return { state: "ok", daysLeft: Infinity, end: null };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = Math.round((end - today) / DAY); // rounding absorbs daylight-saving hours
  const state = daysLeft <= 0 ? "expired" : daysLeft <= WARN_DAYS ? "warn" : "ok";
  return { state, daysLeft, end };
}

export const isExpired = (now) => releaseStatus(now).state === "expired";

export const EXPIRED_MESSAGE =
  "This version of FishFryer is out of date. Download the newest version from " + RELEASES_URL + ".";
