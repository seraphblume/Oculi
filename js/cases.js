// Saved cases: every Genius exam, kept on this device so Goshenite and model selection can learn.
// A case never holds the patient's name. Clinical Study cases from earlier versions are moved in
// once, as blind exams; the old store stays untouched as a backup.
(function (root) {
  "use strict";
  const KEY = "oculi-cases-v1";
  const LEGACY_KEY = "project-dioptra-cases-v1";
  const MIGRATED_KEY = "oculi-cases-migrated";
  const SCHEMA = "oculi-case-1";
  const G = () => root.OculiGoshenite;

  const storage = {
    get(key) { try { return root.localStorage.getItem(key); } catch { return null; } },
    set(key, value) { root.localStorage.setItem(key, value); }
  };

  function list() {
    try { return JSON.parse(storage.get(KEY) || "[]"); } catch { return []; }
  }
  function write(cases) { storage.set(KEY, JSON.stringify(cases)); }

  function newId(date = new Date()) {
    const day = date.toISOString().slice(0, 10);
    const n = list().filter(c => String(c.id).startsWith(`G-${day}`)).length + 1;
    return `G-${day}-${String(n).padStart(3, "0")}`;
  }

  // Insert, or replace the case with the same id.
  function save(record) {
    const cases = list();
    const i = cases.findIndex(c => c.id === record.id);
    if (i >= 0) cases[i] = record; else cases.push(record);
    write(cases);
    return record;
  }

  function update(id, patch) {
    const cases = list();
    const i = cases.findIndex(c => c.id === id);
    if (i < 0) throw new Error(`Case ${id} is no longer on this device.`);
    cases[i] = { ...cases[i], ...patch };
    write(cases);
    return cases[i];
  }

  // ---------------------------------------------------------------- migration

  const rxOnly = r => (r && Number.isFinite(r.sphere) ? { sphere: r.sphere, cylinder: r.cylinder || 0, axis: r.cylinder ? r.axis : 0 } : null);

  function engineInput(rec) {
    const o = rec.observations || {};
    return { ...rec.input, instrument: o.instrument || rec.input.instrument || { vertexMm: 12 }, near: o.near || rec.input.near || {},
      od: { ...rec.input.od, ...(o.od || {}) }, os: { ...rec.input.os, ...(o.os || {}) } };
  }

  // Moves the old Clinical Study cases in, once. Returns { moved, skipped }.
  function migrate(engines = root.DioptraEngines) {
    if (storage.get(MIGRATED_KEY)) return { moved: 0, skipped: 0, already: true };
    let legacy = [];
    try { legacy = JSON.parse(storage.get(LEGACY_KEY) || "[]"); } catch { legacy = []; }
    const cases = list();
    let moved = 0, skipped = 0;
    for (const rec of legacy) {
      const final = rec.actual && { od: rxOnly(rec.actual.od), os: rxOnly(rec.actual.os), add: rec.actual.add ?? null };
      if (!rec.input || !final || !final.od || !final.os) { skipped++; continue; }
      const input = engineInput(rec);
      const proposals = {};
      for (const id of [G().BERYL, G().HELIODOR]) {
        try {
          const p = engines.ENGINES[id].predictCase(input);
          proposals[id] = { od: rxOnly(p.od), os: rxOnly(p.os), add: p.tentativeAdd || null };
        } catch { /* an older record this engine cannot read */ }
      }
      if (!proposals[G().BERYL]) { skipped++; continue; }
      const f = rec.followUp;
      cases.push({
        schema: SCHEMA, id: `CS-${rec.cohort || "study"}-${rec.caseId}`, source: "clinical-study", savedAt: rec.savedAt,
        input: { age: input.age, instrument: input.instrument, near: input.near, od: input.od, os: input.os },
        context: { symptoms: rec.input.symptoms || null, medical: rec.input.medical || null },
        proposals, selection: null,
        verify: { va: (rec.actual.checks && rec.actual.checks.va) || null, outcome: null, rx: final,
          rating: rec.assessment && Number.isInteger(rec.assessment.score) ? rec.assessment.score : null },
        followUp: f ? { assessedAt: f.assessedAt, days: f.followUpDays ?? null, method: f.collectionMethod || null, note: f.note || "",
          tolerance: { status: f.status, action: f.action || null }, adaptation: null } : null
      });
      moved++;
    }
    write(cases);
    storage.set(MIGRATED_KEY, new Date().toISOString());
    return { moved, skipped };
  }

  // ---------------------------------------------------------------- follow-ups

  const daysSince = (iso, now = new Date()) => Math.max(0, Math.floor((now - new Date(iso)) / 86400000));

  // Genius cases whose glasses are in use and have no follow-up yet; due from day 7.
  function pendingFollowUps(now = new Date()) {
    return list().filter(c => c.source === "genius" && c.verify && !c.followUp)
      .map(c => ({ c, days: daysSince(c.savedAt, now) }))
      .sort((a, b) => b.days - a.days);
  }

  // ---------------------------------------------------------------- export

  function csvEscape(value) {
    const text = value == null ? "" : String(value);
    return /[",\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }

  const HEADERS = ["case_id", "source", "saved_at", "age",
    ...["od", "os"].flatMap(e => [`ar_${e}_sph`, `ar_${e}_cyl`, `ar_${e}_axis`]),
    "engine", "recommended_engine", "overridden",
    ...["beryl", "heliodor", "goshenite"].flatMap(n => ["od", "os"].flatMap(e => [`${n}_${e}_sph`, `${n}_${e}_cyl`, `${n}_${e}_axis`])),
    "verify_result", "va_od", "va_os", "va_ou", "rating",
    ...["od", "os"].flatMap(e => [`final_${e}_sph`, `final_${e}_cyl`, `final_${e}_axis`]), "final_add",
    "tolerance_status", "tolerance_action", "adaptation_status", "adaptation_days", "followup_days", "followup_method", "followup_note"];

  function toCSV(cases = list()) {
    const rx = r => (r ? [r.sphere, r.cylinder, r.cylinder ? r.axis : ""] : ["", "", ""]);
    const rows = cases.map(c => {
      const p = c.proposals || {}, v = c.verify || {}, f = c.followUp || {}, s = c.selection || {};
      return [c.id, c.source, c.savedAt, c.input && c.input.age,
        ...rx(c.input && c.input.od), ...rx(c.input && c.input.os),
        s.engine || "", s.recommended || "", s.overridden ? "yes" : s.engine ? "no" : "",
        ...[G().BERYL, G().HELIODOR, G().GOSHENITE].flatMap(id => [...rx(p[id] && p[id].od), ...rx(p[id] && p[id].os)]),
        v.outcome || "", v.va && v.va.od, v.va && v.va.os, v.va && v.va.ou, v.rating,
        ...rx(v.rx && v.rx.od), ...rx(v.rx && v.rx.os), v.rx && v.rx.add,
        f.tolerance && f.tolerance.status, f.tolerance && f.tolerance.action, f.adaptation && f.adaptation.status,
        f.adaptation && f.adaptation.days, f.days, f.method, f.note].map(csvEscape).join(",");
    });
    return [HEADERS.join(","), ...rows].join("\n");
  }

  const api = Object.freeze({ KEY, LEGACY_KEY, MIGRATED_KEY, SCHEMA, list, save, update, newId, migrate, pendingFollowUps, daysSince, toCSV, HEADERS });
  root.OculiCases = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
