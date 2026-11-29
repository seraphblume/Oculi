// Proposal confidence, ported from two studio packages:
//   ZLGp 0.1.0          — exact Gaussian process regression (RBF, Matérn 3/2 and 5/2, ARD),
//                         the same jitter schedule, and the deterministic first restart of
//                         its likelihood search
//   ZLUncertainty 0.1.0 — first-order (linearized) covariance propagation with central
//                         finite-difference Jacobians
// tests/zl-confidence.test.js checks both against the Python packages.
(function (root) {
  "use strict";
  const L = root.ZLLinalg || (typeof require !== "undefined" ? require("./zl-linalg.js") : null);

  // ---------------------------------------------------------------- ZLGp

  function kernel(name = "rbf", variance = 1, lengthScale = 1) {
    if (!["rbf", "matern32", "matern52"].includes(name)) throw new Error("unsupported kernel");
    const scales = Array.isArray(lengthScale) ? lengthScale.slice() : [lengthScale];
    if (!scales.length || scales.some(s => !(s > 0)) || !(variance > 0)) throw new Error("positive variance and length scales required");
    const k = (x, y) => {
      const s = i => scales.length === 1 ? scales[0] : scales[i];
      return x.map(a => y.map(b => {
        let sq = 0, aa = 0, bb = 0, ab = 0;
        for (let i = 0; i < a.length; i++) { const p = a[i] / s(i), q = b[i] / s(i); aa += p * p; bb += q * q; ab += p * q; }
        sq = Math.max(aa + bb - 2 * ab, 0);
        if (name === "rbf") return variance * Math.exp(-0.5 * sq);
        const d = Math.sqrt(sq);
        if (name === "matern32") { const z = Math.sqrt(3) * d; return variance * (1 + z) * Math.exp(-z); }
        const z = Math.sqrt(5) * d; return variance * (1 + z + (z * z) / 3) * Math.exp(-z);
      }));
    };
    k.diagonal = x => x.map(() => variance);
    Object.assign(k, { kernelName: name, variance, lengthScale: scales });
    return k;
  }

  class GaussianProcess {
    constructor(k = kernel(), { normalize = false } = {}) { this.kernel = k; this.normalize = normalize; this.fitted = false; }

    fit(x, y, { noiseVariance = 1e-6 } = {}) {
      const n = x.length, d = n ? x[0].length : 0;
      if (!n || !d || y.length !== n) throw new Error("nonempty X[n,d] and y[n] required");
      const noise = Array.isArray(noiseVariance) ? noiseVariance.slice() : new Array(n).fill(noiseVariance);
      if (noise.some(v => !(v >= 0))) throw new Error("noise variances must be nonnegative");
      const mean = v => v.reduce((s, z) => s + z, 0) / v.length;
      const offset = this.normalize ? x[0].map((_, j) => mean(x.map(r => r[j]))) : new Array(d).fill(0);
      const scale = this.normalize ? x[0].map((_, j) => Math.sqrt(mean(x.map(r => (r[j] - offset[j]) ** 2)))) : new Array(d).fill(1);
      for (let j = 0; j < d; j++) if (scale[j] === 0) scale[j] = 1;
      const xx = x.map(r => r.map((v, j) => (v - offset[j]) / scale[j]));
      const meanOffset = this.normalize ? mean(y) : 0;
      const residual = y.map(v => v - meanOffset);
      const cov = this.kernel(xx, xx).map((r, i) => r.map((v, j) => (i === j ? v + noise[i] : v)));
      const { lower, jitter } = L.cholesky(cov);
      const alpha = L.solveFactor(lower, residual);
      let logDet = 0; for (let i = 0; i < n; i++) logDet += Math.log(lower[i][i]);
      const likelihood = -0.5 * (L.dot(residual, alpha) + 2 * logDet + n * Math.log(2 * Math.PI));
      if (!Number.isFinite(likelihood)) throw new Error("nonfinite GP likelihood");
      Object.assign(this, { xRaw: x, y, noise, offset, scale, meanOffset, x: xx, lower, alpha, likelihood, fitted: true, jitter });
      return { jitter, trainingPoints: n };
    }

    predict(x, { kind = "latent", noiseVariance = null } = {}) {
      if (!this.fitted) throw new Error("fit the GP first");
      const xx = x.map(r => r.map((v, j) => (v - this.offset[j]) / this.scale[j]));
      const cross = this.kernel(this.x, xx);
      const mean = L.transpose(cross).map(col => this.meanOffset + L.dot(col, this.alpha));
      const solved = L.forward(this.lower, cross);
      const st = L.transpose(solved);
      let variance = this.kernel.diagonal(xx).map((v, i) => Math.max(v - L.dot(st[i], st[i]), 0));
      if (kind === "observation") {
        const added = noiseVariance == null ? this.noise[0] : noiseVariance;
        variance = variance.map(v => v + added);
      }
      return { mean, variance, kind };
    }

    // ZLGp's coordinate likelihood search in log space, first (deterministic) restart only.
    optimize(x, y, { noiseVariance = 1e-6, evaluations = 60 } = {}) {
      const name = this.kernel.kernelName;
      let theta = [Math.log(this.kernel.variance), ...this.kernel.lengthScale.map(Math.log)];
      let best = null, used = 0, step = 1;
      const clip = v => Math.min(12, Math.max(-12, v));
      while (used < evaluations && step > 1e-3) {
        let improved = false;
        const candidates = best == null ? [theta] : theta.flatMap((_, j) => [-1, 1].map(sign => theta.map((v, i) => (i === j ? clip(v + sign * step) : v))));
        for (const trial of candidates) {
          if (used >= evaluations) break;
          const model = new GaussianProcess(kernel(name, Math.exp(trial[0]), trial.slice(1).map(Math.exp)), { normalize: this.normalize });
          model.fit(x, y, { noiseVariance });
          used++;
          if (best == null || model.likelihood > best.likelihood) { best = model; theta = trial.slice(); improved = true; }
        }
        if (!improved) step *= 0.5;
      }
      Object.assign(this, best);
      return { status: used === evaluations ? "budget_exhausted" : "search_completed", evaluations: used, logMarginalLikelihood: this.likelihood };
    }
  }

  // ---------------------------------------------------------------- ZLUncertainty

  // Central differences with the same step rule as zl_uncertainty's jacobian: cbrt(eps)·max(1,|x|).
  function jacobian(fn, x, step = null) {
    const y = [].concat(fn(x.slice()));
    const out = y.map(() => new Array(x.length).fill(0));
    for (let j = 0; j < x.length; j++) {
      const h = (step == null ? Math.cbrt(Number.EPSILON) : step) * Math.max(1, Math.abs(x[j]));
      const a = x.slice(), b = x.slice(); a[j] += h; b[j] -= h;
      const ya = [].concat(fn(a)), yb = [].concat(fn(b));
      for (let i = 0; i < y.length; i++) out[i][j] = (ya[i] - yb[i]) / (2 * h);
    }
    return out;
  }

  function linearize(fn, mean, covariance, { jacobianFunction = null } = {}) {
    const value = [].concat(fn(mean.slice()));
    const J = jacobianFunction ? jacobianFunction(mean.slice()) : jacobian(fn, mean);
    const cov = L.matMul(L.matMul(J, covariance), L.transpose(J));
    return { mean: value, covariance: cov, jacobian: J, method: "first_order" };
  }

  const api = Object.freeze({ kernel, GaussianProcess, jacobian, linearize, versions: { gp: "0.1.0", uncertainty: "0.1.0" } });
  root.ZLConfidence = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
