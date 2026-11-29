// Small dense linear algebra for the ZL ports: row-major arrays of arrays, double precision.
// Cholesky (with the same bounded jitter schedule as zl_gp), triangular solves, products.
(function (root) {
  "use strict";

  const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));
  const eye = (n, s = 1) => { const m = zeros(n, n); for (let i = 0; i < n; i++) m[i][i] = s; return m; };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const matVec = (m, v) => m.map(row => dot(row, v));
  const transpose = m => m[0].map((_, j) => m.map(row => row[j]));
  const matMul = (a, b) => {
    const bt = transpose(b);
    return a.map(row => bt.map(col => dot(row, col)));
  };
  const outer = (a, b) => a.map(x => b.map(y => x * y));

  // Plain Cholesky; throws when the matrix is not positive definite.
  function choleskyStrict(a) {
    const n = a.length, l = zeros(n, n);
    for (let j = 0; j < n; j++) {
      let s = a[j][j];
      for (let k = 0; k < j; k++) s -= l[j][k] * l[j][k];
      if (!(s > 0)) throw new Error("matrix is not positive definite");
      l[j][j] = Math.sqrt(s);
      for (let i = j + 1; i < n; i++) {
        let t = a[i][j];
        for (let k = 0; k < j; k++) t -= l[i][k] * l[j][k];
        l[i][j] = t / l[j][j];
      }
    }
    return l;
  }

  // zl_gp's schedule: relative jitter 0, 1e-12, 1e-10, 1e-8 of max(max diag, 1).
  function cholesky(a) {
    const scale = Math.max(Math.max(...a.map((r, i) => r[i])), 1);
    for (const relative of [0, 1e-12, 1e-10, 1e-8]) {
      const jitter = scale * relative;
      try {
        return { lower: choleskyStrict(a.map((r, i) => r.map((v, j) => (i === j ? v + jitter : v)))), jitter };
      } catch { /* next jitter */ }
    }
    throw new Error("covariance failed bounded jitter schedule");
  }

  // Solve L y = b (L lower triangular); b a vector or a matrix of columns.
  function forward(l, b) {
    const n = l.length, vec = !Array.isArray(b[0]);
    const cols = vec ? [b] : transpose(b);
    const out = cols.map(c => {
      const y = new Array(n);
      for (let i = 0; i < n; i++) {
        let s = c[i];
        for (let k = 0; k < i; k++) s -= l[i][k] * y[k];
        y[i] = s / l[i][i];
      }
      return y;
    });
    return vec ? out[0] : transpose(out);
  }

  // Solve L^T x = y.
  function backward(l, y) {
    const n = l.length, vec = !Array.isArray(y[0]);
    const cols = vec ? [y] : transpose(y);
    const out = cols.map(c => {
      const x = new Array(n);
      for (let i = n - 1; i >= 0; i--) {
        let s = c[i];
        for (let k = i + 1; k < n; k++) s -= l[k][i] * x[k];
        x[i] = s / l[i][i];
      }
      return x;
    });
    return vec ? out[0] : transpose(out);
  }

  const solveFactor = (l, b) => backward(l, forward(l, b));

  const api = Object.freeze({ zeros, eye, dot, matVec, transpose, matMul, outer, choleskyStrict, cholesky, forward, backward, solveFactor });
  root.ZLLinalg = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
