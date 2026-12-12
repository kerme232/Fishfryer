# Bundled engine

`stockfish-19-single.js` and `stockfish-19-single.wasm` are Stockfish.js 19.0.2, the full-size,
single-threaded build, copied unchanged from the npm package
[`stockfish@19.0.2`](https://www.npmjs.com/package/stockfish). The `.wasm` file holds the
engine together with its full neural network, which is why it is about 95 MB.

FishFryer doesn't modify the engine. Single-threaded on purpose: at a fixed depth it always
gives the same result for the same position and history, so an analysis can be repeated.

SHA-256:

```
e0e7d840d43fdd3070ff90390573dc75f89ff36798ac94b9daf1e5a83343fd08  stockfish-19-single.js
991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740  stockfish-19-single.wasm
```

- Stockfish: © the Stockfish developers, https://github.com/official-stockfish/Stockfish
- Stockfish.js (WebAssembly port): Nathan Rugg, https://github.com/nmrugg/stockfish.js
- License: GNU GPL v3, the same as FishFryer (see `../LICENSE`).
- Source for this exact build: https://github.com/nmrugg/stockfish.js/tree/v19.0.2

To update, run `npm install` and `npm run vendor`, then change `ENGINE_ID` in `uci.js` so old
saved analyses aren't mixed with the new engine's.
