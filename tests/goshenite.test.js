// Goshenite, model selection, ranges and the Clinical Study migration, on simulated practices.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const G = require("../js/goshenite.js");

const root = path.resolve(__dirname, "..");
let seed = 42;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
const q = v => Math.round(v * 4) / 4;

// A practice where the final Rx runs 0.37 D more minus than Beryl for myopes, and Heliodor is
// 0.5 D off. Blind Clinical Study cases first, then Genius cases on the bandit's choice.
function simulate(n, { start = 0, source = "clinical-study" } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const age = 20 + Math.floor(rand() * 40);
    const eye = () => {
      const sphere = q(-4 + rand() * 6), cylinder = -q(rand() * 1.5);
      return { sphere, cylinder, axis: cylinder ? 1 + Math.floor(rand() * 180) : 0 };
    };
    const beryl = { od: eye(), os: eye(), add: null };
    const truth = e => ({ ...beryl[e], sphere: q(beryl[e].sphere + (beryl[e].sphere < 0 ? -0.37 : 0) + 0.1 * normal()) });
    const final = { od: truth("od"), os: truth("os"), add: null };
    const heliodor = { od: { ...beryl.od, sphere: beryl.od.sphere + 0.5 }, os: { ...beryl.os, sphere: beryl.os.sphere + 0.5 }, add: null };
    out.push({
      schema: "oculi-case-1", id: `S-${start + i}`, source, savedAt: new Date(Date.UTC(2026, 0, 1) + (start + i) * 3600e3).toISOString(),
      input: { age }, proposals: { [G.BERYL]: beryl, [G.HELIODOR]: heliodor }, selection: null,
      verify: { va: { od: "20/20", os: "20/20" }, outcome: null, rx: final, rating: null }, followUp: null
    });
  }
  return out;
}

// Before 20 cases Goshenite stays out; the bandit starts with Beryl.
{
  const s = G.build(simulate(10));
  assert.strictEqual(s.ready, false);
  const pick = G.select(s, { [G.BERYL]: simulate(1)[0].proposals[G.BERYL], [G.HELIODOR]: simulate(1)[0].proposals[G.HELIODOR] }, { age: 40 });
  assert.ok(!pick.eligible.includes(G.GOSHENITE), "Goshenite not offered before it has learned");
  assert.strictEqual(pick.engine, G.BERYL, "Heliodor's blind record is worse");
}

// After 60 blind cases Goshenite has learned the myopic shift, and the bandit prefers it.
const cases = simulate(60);
const state = G.build(cases);
assert.strictEqual(state.ready, true);
assert.strictEqual(state.trained, 60);
{
  const beryl = { od: { sphere: -3, cylinder: 0, axis: 0 }, os: { sphere: -2, cylinder: -0.5, axis: 90 }, add: null };
  const g = G.gosheniteFrom(state.models, beryl, 35);
  assert.strictEqual(g.od.sphere, -3.25, `learned shift: ${JSON.stringify(g.od)}`);
  assert.ok(g.os.sphere <= -2.25 && g.os.cylinder === -0.5 && Math.abs(g.os.axis - 90) <= 3, JSON.stringify(g.os));
  const plus = G.gosheniteFrom(state.models, { od: { sphere: 1.5, cylinder: 0, axis: 0 }, os: { sphere: 1.5, cylinder: 0, axis: 0 } }, 35);
  assert.ok(Math.abs(plus.od.sphere - 1.5) <= 0.25, `no shift for hyperopes: ${plus.od.sphere}`);
  const pick = G.select(state, { [G.BERYL]: beryl, [G.HELIODOR]: beryl }, { age: 35 });
  assert.deepStrictEqual(pick.eligible, G.ARMS);
  assert.strictEqual(pick.engine, G.GOSHENITE, JSON.stringify(pick.scores));
  const st = G.standings(state);
  const by = Object.fromEntries(st.map(r => [r.engine, r]));
  assert.ok(by[G.GOSHENITE].within025 > by[G.BERYL].within025, JSON.stringify(st));
  assert.ok(by[G.BERYL].within025 > by[G.HELIODOR].within025);
}

// The correction is capped: a wild final Rx cannot drag Goshenite more than 0.75 D off Beryl.
{
  const wild = simulate(40).map(c => ({ ...c, verify: { ...c.verify, rx: { od: { ...c.verify.rx.od, sphere: c.verify.rx.od.sphere - 4 }, os: { ...c.verify.rx.os, sphere: c.verify.rx.os.sphere - 4 } } } }));
  const s = G.build(wild);
  const g = G.gosheniteFrom(s.models, { od: { sphere: -2, cylinder: 0, axis: 0 }, os: { sphere: -2, cylinder: 0, axis: 0 } }, 40);
  assert.ok(g.od.sphere >= -2.75, `capped: ${g.od.sphere}`);
}

// Badly tolerated cases teach less than well tolerated ones.
{
  const c = simulate(1)[0];
  assert.strictEqual(G.labelWeight(c, "od"), 1);
  assert.ok(G.labelWeight({ ...c, followUp: { tolerance: { status: "intolerant" } } }, "od") < 0.2);
  assert.ok(G.labelWeight({ ...c, followUp: { adaptation: { status: "gave_up" } } }, "od") < 0.3);
  assert.ok(G.labelWeight({ ...c, verify: { ...c.verify, va: { od: "20/60" } } }, "od") < 1);
}

// Genius feedback: the engine used is rewarded from agreement, VA, rating and, once accepted and
// worn, tolerance and adaptation; a pending follow-up changes nothing.
{
  const c = simulate(1)[0];
  const genius = { ...c, source: "genius", selection: { engine: G.BERYL }, verify: { va: { od: "20/20", os: "20/20" }, outcome: "accepted", rx: c.proposals[G.BERYL], rating: 5 } };
  assert.strictEqual(G.caseReward(genius, c.proposals[G.BERYL]), 1);
  const intolerant = { ...genius, followUp: { tolerance: { status: "intolerant" }, adaptation: { status: "gave_up" } } };
  assert.strictEqual(G.caseReward(intolerant, c.proposals[G.BERYL]), 0.6);
  const refined = { ...genius, verify: { ...genius.verify, outcome: "refined", rx: { ...c.proposals[G.BERYL], od: { ...c.proposals[G.BERYL].od, sphere: c.proposals[G.BERYL].od.sphere - 0.75 } }, rating: 3 } };
  const r = G.caseReward({ ...refined, followUp: intolerant.followUp }, c.proposals[G.BERYL]);
  assert.ok(Math.abs(r - (0.5 + 1 + 0.5) / 3) < 1e-12, `refined Rx: follow-up says nothing about the engine (${r})`);
  // Only the engine used is updated.
  const before = G.build(cases), after = G.build([...cases, { ...genius, savedAt: "2027-01-01T00:00:00Z" }]);
  assert.strictEqual(after.rewards[G.BERYL].length, before.rewards[G.BERYL].length + 1);
  assert.strictEqual(after.rewards[G.HELIODOR].length, before.rewards[G.HELIODOR].length);
}

// Likely range: none before 16 eyes; afterwards a quarter-dioptre-stepped 80 % range.
{
  assert.strictEqual(G.range(G.build(simulate(5)), G.BERYL, cases[0].proposals[G.BERYL], 40).ready, false);
  const r = G.range(state, G.GOSHENITE, { od: { sphere: -2, cylinder: -1, axis: 90 }, os: { sphere: -2, cylinder: 0, axis: 0 } }, 40);
  assert.strictEqual(r.ready, true);
  for (const e of ["od", "os"]) {
    assert.ok(r[e].sphere >= 0.25 && r[e].sphere <= 0.75 && r[e].sphere % 0.25 === 0, JSON.stringify(r[e]));
    assert.ok(r[e].cylinder >= 0.25 && r[e].cylinder % 0.25 === 0);
  }
  assert.ok(r.od.axis >= 1 && r.od.axis <= 90);
  assert.strictEqual(r.os.axis, null, "no axis range without cylinder");
  // Axis 180° sits on the wrap-around; its range must be no wider than the same Rx at 90°.
  const at180 = G.range(state, G.GOSHENITE, { od: { sphere: -2, cylinder: -1, axis: 180 }, os: { sphere: -2, cylinder: -1, axis: 90 } }, 40);
  assert.ok(at180.od.axis <= at180.os.axis + 1 && at180.od.axis < 45, `axis range at 180°: ${JSON.stringify(at180)}`);
  const rb = G.range(state, G.HELIODOR, { od: { sphere: -2, cylinder: 0, axis: 0 }, os: { sphere: -2, cylinder: 0, axis: 0 } }, 40);
  assert.ok(rb.od.sphere >= r.os.sphere, "Heliodor, further off, gets a range at least as wide");
}

// Adaptation: Kaplan–Meier median days, censoring those still adapting or who gave up.
{
  const fu = (status, days, followDays) => ({ followUp: { days: followDays, adaptation: { status, days } } });
  const curve = G.adaptationCurve([fu("adapted", 3, 14), fu("adapted", 5, 14), fu("adapted", 9, 20), fu("adapting", null, 7), fu("gave_up", null, 21), fu("adapted", 4, 10)]);
  assert.strictEqual(curve.n, 6);
  assert.strictEqual(curve.adapted, 4);
  assert.strictEqual(curve.median, 5);
  assert.strictEqual(G.adaptationCurve([fu("adapted", 3, 7)]).median, null, "not enough follow-ups");
}

// Migration: Clinical Study records become blind training cases; bad ones are skipped; runs once.
{
  const store = {};
  const window = { localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
  const ctx = vm.createContext({ window });
  for (const f of ["js/vertex.js", "js/config.js", "js/algorithm.js", "js/config-v03.js", "js/engine-v03.js", "js/config-v10.js", "js/engine-v10.js",
    "js/config-beryl-v11.js", "js/engine-beryl-v11.js", "js/config-heliodor-v10.js", "js/engine-heliodor-v10.js", "js/engines.js",
    "js/zl-linalg.js", "js/zl-learning.js", "js/zl-confidence.js", "js/goshenite.js", "js/cases.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), ctx, { filename: f });
  }
  const ar = { sphere: -2.25, cylinder: -0.75, axis: 180, readings: [{ sphere: -2.25, cylinder: -0.75, axis: 180 }, { sphere: -2.25, cylinder: -0.75, axis: 178 }] };
  store["project-dioptra-cases-v1"] = JSON.stringify([
    { caseId: "C1-001", cohort: "beryl-v1.1", savedAt: "2026-11-20T10:00:00Z", input: { age: 34, od: ar, os: ar, symptoms: { blurredVision: true } },
      observations: { instrument: { vertexMm: 12 }, near: {} },
      actual: { od: { sphere: -2.5, cylinder: -0.75, axis: 180 }, os: { sphere: -2.25, cylinder: -0.5, axis: 175 }, add: null, checks: { va: { od: "20/20", os: "20/25", ou: "20/20" } } },
      assessment: { score: 4 }, followUp: { status: "tolerated", action: "none", followUpDays: 12, collectionMethod: "telephone", assessedAt: "2026-12-02T10:00:00Z", note: "" } },
    { caseId: "C1-002", savedAt: "2026-11-21T10:00:00Z", input: { age: 50 } }
  ]);
  const Cases = window.OculiCases;
  const result = Cases.migrate();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(result)), { moved: 1, skipped: 1 });
  const [c] = Cases.list();
  assert.strictEqual(c.source, "clinical-study");
  assert.strictEqual(c.id, "CS-beryl-v1.1-C1-001");
  assert.ok(c.proposals[G.BERYL] && c.proposals[G.HELIODOR], "both engines proposed on the old input");
  assert.strictEqual(c.verify.rating, 4);
  assert.strictEqual(c.followUp.tolerance.status, "tolerated");
  assert.ok(!("name" in c.input) && !JSON.stringify(c).includes("patientName"));
  assert.ok(Cases.migrate().already, "runs once");
  assert.ok(store["project-dioptra-cases-v1"], "the old store stays as a backup");
  const csv = Cases.toCSV().split("\n");
  assert.strictEqual(csv[0].split(",").length, Cases.HEADERS.length);
  assert.ok(csv[1].startsWith("CS-beryl-v1.1-C1-001,clinical-study,"));
  // Saving and updating a Genius case.
  const id = Cases.newId(new Date("2026-11-29T12:00:00Z"));
  assert.strictEqual(id, "G-2026-11-29-001");
  Cases.save({ id, source: "genius", savedAt: "2026-11-20T12:00:00Z", verify: { outcome: "accepted" }, followUp: null });
  assert.strictEqual(Cases.pendingFollowUps(new Date("2026-11-29T12:00:00Z"))[0].days, 9);
  Cases.update(id, { followUp: { days: 9, tolerance: { status: "tolerated" }, adaptation: { status: "adapted", days: 4 } } });
  assert.strictEqual(Cases.pendingFollowUps().length, 0);
}

console.log("PASS: Goshenite learns and is capped, model selection, ranges, adaptation and the Clinical Study migration");
