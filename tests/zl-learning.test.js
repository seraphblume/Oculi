// Parity: the JS ports of ZLBandit, ZLOnline, ZLSurvival, ZLGp and ZLUncertainty against
// output from the Python packages (tests/fixtures/zl-learning-reference.json).
const assert = require("assert");
const ref = require("./fixtures/zl-learning-reference.json");
const { Bandit, RLS, fitKaplanMeier } = require("../js/zl-learning.js");
const { kernel, GaussianProcess, linearize } = require("../js/zl-confidence.js");

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);
const closeAll = (a, b, tol, msg) => { assert.strictEqual(a.length, b.length, `${msg} length`); a.forEach((v, i) => close(v, b[i], tol, `${msg}[${i}]`)); };

// UCB1: same choices, same scores, cancellations leave statistics alone.
{
  const b = new Bandit(["beryl", "heliodor", "goshenite"], { policy: "ucb" });
  for (const step of ref.ucb) {
    const d = b.select({ eligible: step.eligible });
    assert.strictEqual(d.arm, step.arm);
    for (const [arm, score] of Object.entries(step.scores)) {
      if (score === null) assert.strictEqual(d.scores[arm], Infinity); else close(d.scores[arm], score, 1e-12, `ucb ${arm}`);
    }
    if (step.cancel) b.cancel(d.decisionId); else b.update(d.decisionId, step.reward);
  }
}

// LinUCB with per-arm contexts.
{
  const b = new Bandit(["beryl", "heliodor", "goshenite"], { policy: "linucb", dimension: 3, alpha: 0.7, regularization: 2 });
  for (const step of ref.linucb) {
    const d = b.select({ context: step.context });
    assert.strictEqual(d.arm, step.arm);
    for (const [arm, score] of Object.entries(step.scores)) close(d.scores[arm], score, 1e-10, `linucb ${arm}`);
    b.update(d.decisionId, step.reward);
  }
}

// Weighted RLS with forgetting: predictions before each update, final coefficients and covariance.
{
  const m = new RLS(4, { ridge: 5, forgetting: 0.995 });
  const preds = ref.rls.x.map((x, i) => m.learnOne(x, ref.rls.y[i], { weight: ref.rls.w[i] }).prediction);
  closeAll(preds, ref.rls.pred, 1e-10, "rls prediction");
  closeAll(m.coefficients, ref.rls.coef, 1e-10, "rls coefficients");
  m.covariance.forEach((row, i) => closeAll(row, ref.rls.cov[i], 1e-10, `rls covariance ${i}`));
}

// Kaplan–Meier with ties, censoring and delayed entry.
{
  const km = fitKaplanMeier(ref.km.t, ref.km.e, { entry: ref.km.a, unit: "days" });
  closeAll(km.times, ref.km.times, 0, "km times");
  closeAll(km.survival, ref.km.survival, 1e-12, "km survival");
  closeAll(km.lower, ref.km.lower, 1e-12, "km lower");
  closeAll(km.upper, ref.km.upper, 1e-12, "km upper");
  assert.deepStrictEqual(km.atRisk, ref.km.at_risk);
  assert.strictEqual(km.median, ref.km.median);
  const plain = fitKaplanMeier(ref.km_plain.t, ref.km_plain.e);
  closeAll(plain.survival, ref.km_plain.survival, 1e-12, "km plain");
  assert.strictEqual(plain.median, ref.km_plain.median);
}

// Gaussian process: three kernels with ARD and normalisation, then the likelihood search.
{
  for (const name of ["rbf", "matern32", "matern52"]) {
    const g = new GaussianProcess(kernel(name, 1.3, [0.8, 1.1, 2.0]), { normalize: true });
    g.fit(ref.gp.x, ref.gp.y, { noiseVariance: 0.02 });
    close(g.likelihood, ref.gp[name].lik, 1e-9, `${name} likelihood`);
    const p = g.predict(ref.gp.q, { kind: "observation" });
    closeAll(p.mean, ref.gp[name].mean, 1e-9, `${name} mean`);
    closeAll(p.variance, ref.gp[name].var, 1e-9, `${name} variance`);
  }
  const g = new GaussianProcess(kernel("matern52", 1, [1, 1, 1]), { normalize: true });
  const info = g.optimize(ref.gp.x, ref.gp.y, { noiseVariance: 0.02, evaluations: 40 });
  assert.strictEqual(info.evaluations, ref.gp.optimized.info.evaluations);
  close(info.logMarginalLikelihood, ref.gp.optimized.lik, 1e-9, "optimized likelihood");
  close(g.kernel.variance, ref.gp.optimized.variance, 1e-9, "optimized variance");
  closeAll(g.kernel.lengthScale, ref.gp.optimized.scales, 1e-9, "optimized scales");
  closeAll(g.predict(ref.gp.q).mean, ref.gp.optimized.mean, 1e-8, "optimized mean");
}

// First-order propagation from power vectors to sphere, cylinder and axis.
{
  const pvToRx = ([M, J0, J45]) => {
    const C = -2 * Math.hypot(J0, J45), S = M - C / 2;
    const ax = ((((Math.atan2(J45, J0) * 180) / Math.PI) / 2) % 180 + 180) % 180;
    return [S, C, ax];
  };
  const lin = linearize(pvToRx, ref.linearize.mean, ref.linearize.cov);
  closeAll(lin.mean, ref.linearize.value, 1e-12, "linearize value");
  lin.jacobian.forEach((row, i) => closeAll(row, ref.linearize.jac[i], 1e-7, `jacobian ${i}`));
  lin.covariance.forEach((row, i) => closeAll(row, ref.linearize.out_cov[i], 1e-7, `propagated covariance ${i}`));
}

console.log("PASS: ZL Learning and Confidence ports match ZLBandit, ZLOnline, ZLSurvival, ZLGp and ZLUncertainty");
