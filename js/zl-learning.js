// The learning core for Goshenite and model selection, ported from three studio packages:
//   ZLBandit 0.1.0   — UCB1 and LinUCB selection with pending decisions and delayed rewards
//   ZLOnline 0.1.0   — weighted recursive least squares (prediction before update)
//   ZLSurvival 0.1.1 — Kaplan–Meier with delayed entry and Greenwood log-log intervals
// Only the parts Oculi uses are ported; tests/zl-learning.test.js checks them against the
// Python packages. Thompson sampling is not ported: Oculi needs choices it can replay exactly.
(function (root) {
  "use strict";
  const L = root.ZLLinalg || (typeof require !== "undefined" ? require("./zl-linalg.js") : null);

  // ---------------------------------------------------------------- ZLBandit

  class Bandit {
    constructor(arms, { policy = "ucb", dimension = null, alpha = 1, regularization = 1, maxPending = 10000 } = {}) {
      if (!["ucb", "linucb"].includes(policy)) throw new Error("unknown policy");
      arms = [...arms];
      if (!arms.length || new Set(arms).size !== arms.length || arms.some(a => typeof a !== "string" || !a)) throw new Error("arms must be unique nonempty strings");
      if (!(alpha >= 0) || !(regularization > 0) || !Number.isInteger(maxPending) || maxPending < 1) throw new Error("invalid exploration, regularization or pending limit");
      if (policy === "linucb") {
        if (!Number.isInteger(dimension) || dimension < 1 || dimension > 4096) throw new Error("context dimension exceeds limits");
      } else if (dimension != null) throw new Error("noncontextual policy does not use dimension");
      Object.assign(this, { policy, dimension, alpha, regularization, maxPending });
      this.arms = {}; this.pending = {}; this.sequence = 0; this.totalUpdates = 0;
      for (const arm of arms) this.addArm(arm);
    }

    addArm(arm) {
      if (typeof arm !== "string" || !arm || arm in this.arms) throw new Error("arm must be new and named");
      this.arms[arm] = {
        active: true, count: 0, sum: 0,
        matrix: this.dimension == null ? null : L.eye(this.dimension, this.regularization),
        vector: this.dimension == null ? null : new Array(this.dimension).fill(0)
      };
    }

    retireArm(arm) { if (!(arm in this.arms)) throw new Error("unknown arm"); this.arms[arm].active = false; }

    // Scores every eligible arm; ties go to the first in eligible order. Missing feedback is not a zero reward.
    select({ eligible = null, context = null } = {}) {
      if (Object.keys(this.pending).length >= this.maxPending) throw new Error("pending decision limit reached");
      eligible = eligible == null ? Object.keys(this.arms).filter(a => this.arms[a].active) : [...eligible];
      if (!eligible.length || new Set(eligible).size !== eligible.length || eligible.some(a => !(a in this.arms) || !this.arms[a].active)) {
        throw new Error("eligible arms must be distinct, known and active");
      }
      const features = {};
      if (this.dimension != null) {
        for (const arm of eligible) {
          const x = Array.isArray(context) ? context : context && context[arm];
          if (!x || x.length !== this.dimension || x.some(v => !Number.isFinite(v))) throw new Error("context must be a finite vector or eligible-arm feature mapping");
          features[arm] = x.slice();
        }
      } else if (context != null) throw new Error("policy does not use context");
      const scores = {};
      for (const arm of eligible) {
        const s = this.arms[arm];
        if (this.policy === "ucb") {
          scores[arm] = s.count === 0 ? Infinity : s.sum / s.count + Math.sqrt((2 * Math.log(Math.max(1, this.totalUpdates))) / s.count);
        } else {
          const x = features[arm];
          const lower = L.choleskyStrict(s.matrix);
          const theta = L.backward(lower, L.forward(lower, s.vector));
          const projected = L.forward(lower, x);
          scores[arm] = L.dot(x, theta) + this.alpha * Math.hypot(...projected);
        }
      }
      let chosen = eligible[0];
      for (const arm of eligible) if (scores[arm] > scores[chosen]) chosen = arm;
      const id = String(this.sequence);
      this.pending[id] = { arm: chosen, context: features[chosen] || null };
      this.sequence += 1;
      return { decisionId: id, arm: chosen, scores, probability: 1, policy: this.policy };
    }

    update(decisionId, reward) {
      if (!(decisionId in this.pending)) throw new Error("unknown, cancelled or already updated decision");
      reward = Number(reward);
      if (!Number.isFinite(reward)) throw new Error("reward must be finite");
      if (this.policy === "ucb" && !(reward >= 0 && reward <= 1)) throw new Error("UCB1 assumes rewards in [0,1]");
      const record = this.pending[decisionId];
      const s = this.arms[record.arm];
      s.count += 1; s.sum += reward;
      if (this.dimension != null) {
        const x = record.context;
        for (let i = 0; i < x.length; i++) { for (let j = 0; j < x.length; j++) s.matrix[i][j] += x[i] * x[j]; s.vector[i] += reward * x[i]; }
      }
      delete this.pending[decisionId];
      this.totalUpdates += 1;
      return { arm: record.arm, count: s.count, pending: Object.keys(this.pending).length, totalUpdates: this.totalUpdates };
    }

    // Missing feedback is discarded explicitly; cancelling never updates the statistics.
    cancel(decisionId) {
      if (!(decisionId in this.pending)) throw new Error("unknown or resolved decision");
      delete this.pending[decisionId];
    }
  }

  // ---------------------------------------------------------------- ZLOnline: RLS

  class RLS {
    constructor(dimension, { ridge = 1, forgetting = 1, schema = "features-v1" } = {}) {
      if (!Number.isInteger(dimension) || dimension < 1 || dimension > 4096 || !(ridge > 0) || !(forgetting > 0 && forgetting <= 1)) {
        throw new Error("invalid RLS dimensions or regularization");
      }
      Object.assign(this, { dimension, ridge, forgetting, schema });
      this.coefficients = new Array(dimension).fill(0);
      this.covariance = L.eye(dimension, 1 / ridge);
      this.count = 0;
    }

    check(x) {
      if (!Array.isArray(x) || x.length !== this.dimension || x.some(v => !Number.isFinite(v))) throw new Error("feature schema dimension mismatch");
      return x;
    }

    predictOne(x) { return L.dot(this.check(x), this.coefficients); }

    // Predictive variance of the linear part, x' P x: how unsure the coefficients still are.
    varianceOne(x) { return L.dot(this.check(x), L.matVec(this.covariance, x)); }

    learnOne(x, y, { weight = 1, schema = null } = {}) {
      this.check(x);
      if (schema != null && schema !== this.schema) throw new Error("feature schema mismatch");
      if (!Number.isFinite(y) || !(weight > 0)) throw new Error("finite target and positive weight required");
      const prediction = this.predictOne(x), loss = (y - prediction) ** 2;
      const prior = this.covariance.map(r => r.map(v => v / this.forgetting));
      const projected = L.matVec(prior, x);
      const denominator = 1 / weight + L.dot(x, projected);
      if (!(denominator > 0)) throw new Error("invalid RLS information");
      const gain = projected.map(v => v / denominator);
      const coefficients = this.coefficients.map((c, i) => c + gain[i] * (y - prediction));
      let covariance = prior.map((r, i) => r.map((v, j) => v - (projected[i] * projected[j]) / denominator));
      covariance = covariance.map((r, i) => r.map((v, j) => (v + covariance[j][i]) / 2));
      if (covariance.some((r, i) => !(r[i] > 0)) || coefficients.some(c => !Number.isFinite(c))) throw new Error("RLS update lost numerical validity");
      this.coefficients = coefficients; this.covariance = covariance; this.count += 1;
      return { prediction, loss, count: this.count };
    }
  }

  // ---------------------------------------------------------------- ZLSurvival: Kaplan–Meier

  function fitKaplanMeier(times, events, { entry = null, unit = "time" } = {}) {
    const t = times.map(Number), e = events.map(v => (v === true || v === 1 ? 1 : v === false || v === 0 ? 0 : NaN));
    if (!t.length || t.length !== e.length || t.some(v => !(v >= 0)) || e.some(v => Number.isNaN(v))) {
      throw new Error("nonnegative times and binary event indicators required");
    }
    const a = entry == null ? t.map(() => 0) : entry.map(Number);
    if (a.length !== t.length || a.some((v, i) => !(v >= 0 && v <= t[i]))) throw new Error("require 0 <= entry <= exit");
    const grid = [...new Set(t)].sort((x, y) => x - y);
    const out = { times: grid, survival: [], lower: [], upper: [], atRisk: [], events: [], median: null, unit };
    let probability = 1, greenwood = 0;
    for (const point of grid) {
      let risk = 0, death = 0;
      for (let i = 0; i < t.length; i++) {
        if (a[i] <= point && t[i] >= point) risk++;
        if (t[i] === point && e[i]) death++;
      }
      if (death > risk || risk === 0) throw new Error("invalid risk set");
      if (death) {
        probability *= 1 - death / risk;
        if (risk > death) greenwood += death / (risk * (risk - death));
      }
      let lo, hi;
      if (probability === 0 || probability === 1) lo = hi = probability;
      else {
        const center = Math.log(-Math.log(probability)), error = Math.sqrt(greenwood) / Math.abs(Math.log(probability));
        lo = Math.exp(-Math.exp(center + 1.96 * error)); hi = Math.exp(-Math.exp(center - 1.96 * error));
      }
      out.survival.push(probability); out.lower.push(lo); out.upper.push(hi); out.atRisk.push(risk); out.events.push(death);
    }
    const crossed = out.survival.findIndex(s => s <= 0.5);
    out.median = crossed < 0 ? null : grid[crossed];
    out.predict = q => { let i = -1; for (let k = 0; k < grid.length && grid[k] <= q; k++) i = k; return i < 0 ? 1 : out.survival[i]; };
    return out;
  }

  const api = Object.freeze({ Bandit, RLS, fitKaplanMeier, versions: { bandit: "0.1.0", online: "0.1.0", survival: "0.1.1" } });
  root.ZLLearning = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
