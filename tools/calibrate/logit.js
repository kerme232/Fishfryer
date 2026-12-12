// Logistic regression by Newton's method, with a small ridge penalty to keep it steady.
// We standardise every column except the first (the intercept) for the fit, and return
// coefficients for the raw columns.

function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    if (Math.abs(d) < 1e-12) throw new Error("singular system");
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function fitLogistic(X, y, { lambda = 1, iterations = 50, tolerance = 1e-9 } = {}) {
  const n = X.length;
  const k = X[0].length;
  const mu = new Array(k).fill(0);
  const sd = new Array(k).fill(1);
  for (let j = 1; j < k; j++) {
    let m = 0;
    for (const x of X) m += x[j];
    m /= n;
    let v = 0;
    for (const x of X) v += (x[j] - m) ** 2;
    mu[j] = m;
    sd[j] = Math.sqrt(v / n) || 1;
  }
  const Z = X.map((x) => x.map((v, j) => (j ? (v - mu[j]) / sd[j] : 1)));
  let beta = new Array(k).fill(0);
  let last = Infinity;
  for (let it = 0; it < iterations; it++) {
    const g = new Array(k).fill(0);
    const H = Array.from({ length: k }, () => new Array(k).fill(0));
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const z = Z[i];
      let eta = 0;
      for (let j = 0; j < k; j++) eta += beta[j] * z[j];
      const p = 1 / (1 + Math.exp(-eta));
      ll += y[i] ? Math.log(Math.max(p, 1e-12)) : Math.log(Math.max(1 - p, 1e-12));
      const w = p * (1 - p);
      const r = y[i] - p;
      for (let a = 0; a < k; a++) {
        g[a] += r * z[a];
        const wa = w * z[a];
        for (let b = a; b < k; b++) H[a][b] += wa * z[b];
      }
    }
    for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a];
    for (let j = 1; j < k; j++) {
      g[j] -= lambda * beta[j];
      H[j][j] += lambda;
      ll -= (lambda / 2) * beta[j] ** 2;
    }
    const step = solve(H, g);
    beta = beta.map((b, j) => b + step[j]);
    if (Math.abs(last - ll) < tolerance * Math.max(1, Math.abs(ll))) break;
    last = ll;
  }
  // Back to the raw columns.
  const coef = beta.map((b, j) => (j ? b / sd[j] : b));
  coef[0] = beta[0] - beta.slice(1).reduce((a, b, j) => a + (b * mu[j + 1]) / sd[j + 1], 0);
  return coef;
}

export function logLoss(ps, ys) {
  let s = 0;
  for (let i = 0; i < ps.length; i++) s -= ys[i] ? Math.log(Math.max(ps[i], 1e-12)) : Math.log(Math.max(1 - ps[i], 1e-12));
  return s / ps.length;
}

// Poisson regression with a log link, fitted the same way (Newton's method, ridge penalty,
// standardised columns). We use it for a move's expected loss, which is zero for most moves
// and large for a few. It's a quasi-likelihood fit: only the mean has to be right.
export function fitLogLinear(X, y, { lambda = 1, iterations = 60, tolerance = 1e-10 } = {}) {
  const n = X.length;
  const k = X[0].length;
  const mu = new Array(k).fill(0);
  const sd = new Array(k).fill(1);
  for (let j = 1; j < k; j++) {
    let m = 0;
    for (const x of X) m += x[j];
    m /= n;
    let v = 0;
    for (const x of X) v += (x[j] - m) ** 2;
    mu[j] = m;
    sd[j] = Math.sqrt(v / n) || 1;
  }
  const Z = X.map((x) => x.map((v, j) => (j ? (v - mu[j]) / sd[j] : 1)));
  const ybar = y.reduce((a, b) => a + b, 0) / n;
  let beta = new Array(k).fill(0);
  beta[0] = Math.log(Math.max(ybar, 1e-6));
  let last = -Infinity;
  for (let it = 0; it < iterations; it++) {
    const g = new Array(k).fill(0);
    const H = Array.from({ length: k }, () => new Array(k).fill(0));
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const z = Z[i];
      let eta = 0;
      for (let j = 0; j < k; j++) eta += beta[j] * z[j];
      const m = Math.exp(Math.min(eta, 30));
      ll += y[i] * eta - m;
      const r = y[i] - m;
      for (let a = 0; a < k; a++) {
        g[a] += r * z[a];
        const wa = m * z[a];
        for (let b = a; b < k; b++) H[a][b] += wa * z[b];
      }
    }
    for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a];
    // Scale the penalty to the size of the losses so it stays small.
    const lam = lambda * Math.max(ybar, 1);
    for (let j = 1; j < k; j++) {
      g[j] -= lam * beta[j];
      H[j][j] += lam;
      ll -= (lam / 2) * beta[j] ** 2;
    }
    const step = solve(H, g);
    // Damped: no coefficient moves by more than 1 in one step.
    const big = Math.max(1, ...step.map(Math.abs));
    beta = beta.map((b, j) => b + step[j] / big);
    if (Math.abs(ll - last) < tolerance * Math.max(1, Math.abs(ll))) break;
    last = ll;
  }
  const coef = beta.map((b, j) => (j ? b / sd[j] : b));
  coef[0] = beta[0] - beta.slice(1).reduce((a, b, j) => a + (b * mu[j + 1]) / sd[j + 1], 0);
  return coef;
}
