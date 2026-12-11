# Bundled engine

`stockfish-19-lite-single.js` and `stockfish-19-lite-single.wasm` are Stockfish.js 19.0.2,
the "lite, single-threaded" build, copied unchanged from the npm package
[`stockfish@19.0.2`](https://www.npmjs.com/package/stockfish).

- Stockfish: © the Stockfish developers, https://github.com/official-stockfish/Stockfish
- Stockfish.js (WebAssembly port): Nathan Rugg, https://github.com/nmrugg/stockfish.js
- License: GNU GPL v3, the same as FishFryer (see `../LICENSE`).
- Source for this exact build: https://github.com/nmrugg/stockfish.js/tree/v19.0.2

To update, run `npm install` and `npm run vendor`, then change `ENGINE_ID` in `uci.js` so old
saved analyses aren't mixed with the new engine's.
