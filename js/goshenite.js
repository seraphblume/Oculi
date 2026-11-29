// Goshenite and model selection.
//
// Goshenite 1.0 is Beryl 1.1 plus a learned correction: three weighted recursive-least-squares
// models (ZLOnline) predict how far the verified final Rx sits from Beryl's proposal, in power
// vectors. Each verified case teaches it, weighted by how well its final Rx turned out
// (visual acuity, tolerance, adaptation). The correction is capped, so Goshenite never strays
// far from Beryl, and it only proposes once it has learned from MIN_TRAINING cases.
//
// Model selection is a UCB1 bandit (ZLBandit) over Beryl, Heliodor and Goshenite. It replays
// every case in order: blind Clinical Study exams score every engine against the final Rx;
// Genius cases score only the engine that was used, from its agreement with the final Rx, VA,
// the optometrist's rating and, for an accepted Rx, the patient's tolerance and adaptation.
//
// The likely range comes from a Gaussian process (ZLGp) on each engine's past errors,
// propagated to sphere, cylinder and axis (ZLUncertainty). Adaptation time is a Kaplan–Meier
// curve (ZLSurvival). Everything is rebuilt from the saved cases; no model is stored.
(function (root) {
  "use strict";
  const { Bandit, RLS, fitKaplanMeier } = root.ZLLearning || require("./zl-learning.js");
  const { kernel, GaussianProcess, linearize } = root.ZLConfidence || require("./zl-confidence.js");

  const BERYL = "beryl-v1.1", HELIODOR = "heliodor-v1.0", GOSHENITE = "goshenite-v1.0";
  const ARMS = [BERYL, HELIODOR, GOSHENITE];
  const LABELS = { [BERYL]: "Beryl 1.1", [HELIODOR]: "Heliodor 1.0", [GOSHENITE]: "Goshenite 1.0" };
  const EYES = ["od", "os"];
  const MIN_TRAINING = 20;      // verified cases before Goshenite proposes
  const MIN_RANGE_EYES = 16;    // eyes with a known error before an engine shows a range
  const RANGE_WINDOW = 120;     // most recent eyes the range is fitted on
  const NOISE_VAR = 0.0625;     // (0.25 D)²: a single refraction's repeatability
  const RIDGE = 4;              // prior coefficient sd 0.5 D, before any case
  const FORGETTING = 0.999;     // slowly favour recent cases
  const CAP = { m: 0.75, j: 0.5 }; // largest correction Goshenite may make on Beryl, in D
  const Z80 = 1.2816;           // two-sided 80 % interval

  // ---------------------------------------------------------------- power vectors

  const pv = rx => {
    const c = rx.cylinder || 0, a = ((rx.axis || 0) * Math.PI) / 90;
    return [rx.sphere + c / 2, (-c / 2) * Math.cos(a), (-c / 2) * Math.sin(a)];
  };
  function fromPv([M, J0, J45]) {
    const C = -2 * Math.hypot(J0, J45);
    let axis = ((((Math.atan2(J45, J0) * 180) / Math.PI) / 2) % 180 + 180) % 180;
    return { sphere: M - C / 2, cylinder: C, axis };
  }
  const q = v => Math.round(v * 4) / 4 + 0;
  function roundRx(rx) {
    const cylinder = Math.min(0, q(rx.cylinder));
    const axis = cylinder === 0 ? 0 : Math.round(rx.axis) % 180 || 180;
    return { sphere: q(rx.sphere), cylinder, axis };
  }
  const distance = (a, b) => { const x = pv(a), y = pv(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

  // ---------------------------------------------------------------- outcomes

  // "20/25" → 0.8. Anything else (CF, HM, blank) counts as unknown.
  function vaDecimal(text) {
    const m = /^\s*20\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(String(text || ""));
    return m ? 20 / Number(m[1]) : null;
  }
  const TOLERANCE = { tolerated: 1, minor_symptoms: 0.6, intolerant: 0, not_worn: 0.3 };
  const TOLERANCE_WEIGHT = { tolerated: 1, minor_symptoms: 0.7, intolerant: 0.15, not_worn: 0.4 };
  const ADAPTATION = { adapted: 1, adapting: 0.6, gave_up: 0 };
  const ADAPTATION_WEIGHT = { adapted: 1, adapting: 0.8, gave_up: 0.25 };

  // How much a case's final Rx can be trusted as the right answer, per eye.
  function labelWeight(c, eye) {
    const v = c.verify || {};
    let w = 1;
    const va = vaDecimal(v.va && v.va[eye]);
    // Genius records VA through the proposal; it describes the final Rx only when that was accepted.
    if (va != null && (c.source === "clinical-study" || v.outcome === "accepted")) w *= va >= 0.8 ? 1 : va >= 0.5 ? 0.6 : 0.3;
    const f = c.followUp || {};
    if (f.tolerance && f.tolerance.status in TOLERANCE_WEIGHT) w *= TOLERANCE_WEIGHT[f.tolerance.status];
    if (f.adaptation && f.adaptation.status in ADAPTATION_WEIGHT) w *= ADAPTATION_WEIGHT[f.adaptation.status];
    return w;
  }

  // Agreement between a proposal and the final Rx: 1 when they match, 0 from 0.75 D apart.
  const agreement = (p, final) => EYES.reduce((s, e) => s + Math.max(0, 1 - distance(p[e], final[e]) / 0.75), 0) / 2;

  // Reward for the engine a Genius case actually used: the mean of the signals it has.
  function caseReward(c, proposal) {
    const v = c.verify;
    const parts = [v.outcome === "accepted" ? 1 : agreement(proposal, v.rx)];
    const vas = EYES.map(e => vaDecimal(v.va && v.va[e])).filter(x => x != null);
    if (vas.length) parts.push(vas.reduce((s, x) => s + Math.min(1, x), 0) / vas.length);
    if (Number.isInteger(v.rating)) parts.push((v.rating - 1) / 4);
    const f = c.followUp || {};
    if (v.outcome === "accepted") { // the patient wore this engine's Rx
      if (f.tolerance && f.tolerance.status in TOLERANCE) parts.push(TOLERANCE[f.tolerance.status]);
      if (f.adaptation && f.adaptation.status in ADAPTATION) parts.push(ADAPTATION[f.adaptation.status]);
    }
    return parts.reduce((s, x) => s + x, 0) / parts.length;
  }

  // ---------------------------------------------------------------- Goshenite

  const features = (rx, age) => { const v = pv(rx); return [1, v[0] / 4, v[1], v[2], ((age ?? 45) - 45) / 20]; };
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));

  function gosheniteFrom(models, beryl, age) {
    const out = { add: beryl.add };
    for (const e of EYES) {
      const x = features(beryl[e], age), b = pv(beryl[e]);
      const d = models.map(m => m.predictOne(x));
      out[e] = roundRx(fromPv([b[0] + clamp(d[0], CAP.m), b[1] + clamp(d[1], CAP.j), b[2] + clamp(d[2], CAP.j)]));
    }
    return out;
  }

  // ---------------------------------------------------------------- replay

  function verified(c) {
    return c && c.verify && c.verify.rx && c.verify.rx.od && c.verify.rx.os && c.proposals && c.proposals[BERYL];
  }

  /** Rebuild every model from the saved cases (oldest first). */
  function build(cases) {
    const list = cases.filter(verified).slice().sort((a, b) => String(a.savedAt).localeCompare(String(b.savedAt)));
    const models = [0, 1, 2].map(() => new RLS(5, { ridge: RIDGE, forgetting: FORGETTING }));
    const bandit = new Bandit(ARMS, { policy: "ucb" });
    const errors = Object.fromEntries(ARMS.map(a => [a, []]));   // [{ features, residual pv, distance }]
    const rewards = Object.fromEntries(ARMS.map(a => [a, []]));
    let trained = 0;
    for (const c of list) {
      const final = c.verify.rx, age = c.input && c.input.age;
      const proposals = { ...c.proposals };
      // Goshenite's prediction before it learns from this case (stored when it was the proposal shown).
      if (!proposals[GOSHENITE] && trained >= MIN_TRAINING) proposals[GOSHENITE] = gosheniteFrom(models, c.proposals[BERYL], age);
      // An engine is scored on blind Clinical Study exams, and on Genius cases where it was used: a
      // final Rx refined from another engine's proposal leans towards that engine.
      const scored = c.source === "clinical-study" ? ARMS.filter(a => proposals[a])
        : c.selection && proposals[c.selection.engine] ? [c.selection.engine] : [];
      for (const arm of scored) {
        const p = proposals[arm];
        for (const e of EYES) {
          const a = pv(p[e]), f = pv(final[e]);
          errors[arm].push({ z: [a[0] / 4, a[1], a[2], ((age ?? 45) - 45) / 20], r: [f[0] - a[0], f[1] - a[1], f[2] - a[2]], d: distance(p[e], final[e]) });
        }
        const r = c.source === "clinical-study" ? agreement(p, final) : caseReward(c, p);
        bandit.update(bandit.select({ eligible: [arm] }).decisionId, r);
        rewards[arm].push(r);
      }
      let learned = false;
      for (const e of EYES) {
        const w = labelWeight(c, e);
        if (!(w > 0)) continue;
        const x = features(c.proposals[BERYL][e], age), b = pv(c.proposals[BERYL][e]), f = pv(final[e]);
        models.forEach((m, k) => m.learnOne(x, f[k] - b[k], { weight: w / NOISE_VAR }));
        learned = true;
      }
      if (learned) trained += 1;
    }
    const adaptation = adaptationCurve(cases);
    return { models, bandit, errors, rewards, trained, ready: trained >= MIN_TRAINING, cases: list.length, adaptation };
  }

  // ---------------------------------------------------------------- propose

  /** Choose the engine for a new case. proposals: { [engineId]: { od, os, add } } without Goshenite. */
  function select(state, proposals, input) {
    const all = { ...proposals };
    if (state.ready) all[GOSHENITE] = gosheniteFrom(state.models, proposals[BERYL], input.age);
    const eligible = ARMS.filter(a => all[a]);
    // A copy of the replayed bandit, so choosing never changes the saved statistics.
    const bandit = Object.assign(Object.create(Bandit.prototype), JSON.parse(JSON.stringify(state.bandit)));
    const decision = bandit.select({ eligible });
    return { engine: decision.arm, eligible, proposals: all, scores: decision.scores };
  }

  // 80 % range around an engine's proposal, from a GP on that engine's recent errors.
  function range(state, engine, proposal, age) {
    const past = state.errors[engine].slice(-RANGE_WINDOW);
    if (past.length < MIN_RANGE_EYES) return { ready: false, eyes: past.length, needed: MIN_RANGE_EYES };
    const out = { ready: true, eyes: past.length };
    const X = past.map(p => p.z);
    const gps = [0, 1, 2].map(k => {
      const y = past.map(p => p.r[k]);
      const mean = y.reduce((s, v) => s + v, 0) / y.length;
      const variance = Math.max(y.reduce((s, v) => s + (v - mean) ** 2, 0) / y.length, 0.005);
      const g = new GaussianProcess(kernel("matern52", variance, [1, 1, 1, 1]), { normalize: true });
      g.optimize(X, y, { noiseVariance: 0.02, evaluations: 20 });
      return g;
    });
    for (const e of EYES) {
      const a = pv(proposal[e]);
      const z = [a[0] / 4, a[1], a[2], ((age ?? 45) - 45) / 20];
      const v = gps.map(g => g.predict([z], { kind: "observation" }).variance[0]);
      // Axis unwrapped around the proposal's own, so 179° and 1° are 2° apart, not 178°.
      const ref = fromPv(a).axis;
      const lin = linearize(x => { const r = fromPv(x); return [r.sphere, r.cylinder, ref + ((((r.axis - ref) % 180) + 270) % 180) - 90]; }, a,
        [[v[0], 0, 0], [0, v[1], 0], [0, 0, v[2]]]);
      const sd = lin.covariance.map((row, i) => Math.sqrt(Math.max(row[i], 0)));
      const step = x => Math.max(0.25, Math.ceil((Z80 * x) / 0.25 - 1e-9) * 0.25);
      out[e] = {
        sphere: step(sd[0]), cylinder: step(sd[1]),
        axis: proposal[e].cylinder <= -0.5 ? Math.min(90, Math.max(1, Math.ceil(Z80 * sd[2]))) : null
      };
    }
    return out;
  }

  // ---------------------------------------------------------------- adaptation

  // Days to adapt: adapted is the event; still adapting or gave up is censored at the follow-up.
  function adaptationCurve(cases) {
    const rows = cases.filter(c => c.followUp && c.followUp.adaptation && c.followUp.adaptation.status).map(c => c.followUp);
    if (rows.length < 3) return { n: rows.length, median: null };
    const times = rows.map(f => Math.max(0, Number(f.adaptation.status === "adapted" ? f.adaptation.days : f.days) || 0));
    const events = rows.map(f => (f.adaptation.status === "adapted" ? 1 : 0));
    const km = fitKaplanMeier(times, events, { unit: "days" });
    return { n: rows.length, adapted: events.reduce((s, v) => s + v, 0), median: km.median, km };
  }

  // ---------------------------------------------------------------- standings

  function standings(state) {
    return ARMS.map(arm => {
      const r = state.rewards[arm], e = state.errors[arm];
      return {
        engine: arm, label: LABELS[arm], cases: r.length,
        reward: r.length ? r.reduce((s, v) => s + v, 0) / r.length : null,
        within025: e.length ? e.filter(x => x.d <= 0.25 + 1e-9).length / e.length : null,
        eyes: e.length
      };
    });
  }

  const api = Object.freeze({
    BERYL, HELIODOR, GOSHENITE, ARMS, LABELS, MIN_TRAINING, MIN_RANGE_EYES, CAP,
    pv, fromPv, roundRx, distance, vaDecimal, labelWeight, agreement, caseReward,
    build, select, range, adaptationCurve, standings, gosheniteFrom
  });
  root.OculiGoshenite = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
