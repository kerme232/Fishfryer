// FishFryer is switched off for now. While AVAILABLE is false, every FishFryer page shows only
// "Coming Soon" and a link to the source (shared/expiry-gate.js), and the engine and the
// chess.com requests refuse to start. The manifest asks for no access to chess.com either.
// The tests check the rest of the code on a copy with this set to true (test/switch-on.mjs,
// test/e2e/run.js).

export const AVAILABLE = false;
export const SOURCE_URL = "https://github.com/kerme232/Fishfryer";
export const COMING_SOON_MESSAGE = "FishFryer is coming soon. Its source is at " + SOURCE_URL + ".";
