// Placeholder until tools/calibrate/fit.js writes the measured values: the old estimates.
const GUESS = [
  [600, 130, 0.28, 0.30],
  [1000, 100, 0.33, 0.38],
  [1400, 75, 0.38, 0.46],
  [1800, 55, 0.43, 0.54],
  [2200, 38, 0.48, 0.62],
];
export const CALIBRATION = {
  measured: false,
  depth: 16,
  curves: { bullet: GUESS, blitz: GUESS, rapid: GUESS, daily: GUESS },
  spread: { lossMove: 1.6, lossGame: 0.15, lossPlayer: 0.2, topMove: 1, topGame: 0.036, topPlayer: 0.048, onlyMove: 1, onlyGame: 0.048, onlyPlayer: 0.064 },
  rho: 0.5,
  rhoGrowth: 0.3,
  sample: null,
};
