#!/usr/bin/env node
// Synthetic cases only, in isolated Chromium storage. Requires Playwright + Chromium.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright");

// Measure only after a resize has laid out: two animation frames once the fonts are in.
const settle = page => page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));

// One Clinical Study record in the old format, as an earlier version saved it.
const AR = { sphere: -2.25, cylinder: -0.75, axis: 180, readings: [{ sphere: -2.25, cylinder: -0.75, axis: 180 }, { sphere: -2.25, cylinder: -0.75, axis: 178 }] };
const LEGACY = [{ schema: "dioptra-case-5", caseId: "C1-001", cohort: "beryl-v1.1", savedAt: "2026-11-20T10:00:00.000Z",
  input: { caseId: "C1-001", age: 34, symptoms: { blurredVision: true }, od: AR, os: AR }, observations: { instrument: { vertexMm: 12 }, near: {} },
  actual: { od: { sphere: -2.5, cylinder: -0.75, axis: 180 }, os: { sphere: -2.25, cylinder: -0.5, axis: 175 }, add: null, checks: { va: { od: "20/20", os: "20/25", ou: "20/20" } } },
  assessment: { score: 4 }, followUp: null }];


const root = path.resolve(__dirname, "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webmanifest": "application/manifest+json" };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
    res.end(await fs.readFile(file));
  } catch { res.writeHead(404).end(); }
});

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DIOPTRA_BROWSER_CHANNEL ? { channel: process.env.DIOPTRA_BROWSER_CHANNEL } : {}) });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    const scannerDialogs = [];
    let acceptScannerImport = true;
    page.on("pageerror", err => errors.push(err.message));
    page.on("dialog", async dialog => {
      scannerDialogs.push(dialog.message());
      if (acceptScannerImport) await dialog.accept();
      else await dialog.dismiss();
    });
    const url = `http://127.0.0.1:${server.address().port}`;
    await page.goto(url);

    // Studio surface: the first-run splash appears once, waits for Continue, then never again.
    assert.equal(await page.locator("#zlSplash").isVisible(), true, "first run shows the splash");
    assert.match(await page.locator("#zlSplash").innerText(), /ZEPHENIALABS[\s\S]*Oculi[\s\S]*Refraction, focused\./i);
    assert.doesNotMatch(await page.locator("#zlSplash").innerText(), /Beryl|medical device/i, "the splash carries only the tagline");
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("zlSplash")).backgroundColor), "rgb(244, 242, 248)", "Zephyr light ground on a light device");
    await page.locator("#zlSplashContinue").click();
    assert.equal(await page.locator("#zlSplash").isVisible(), false);
    await page.reload();
    assert.equal(await page.locator("#zlSplash").isVisible(), false, "the splash shows once per install");

    // The O(n!) coat: IBM Plex on the theme's ground and ink; the About sheet picks the theme.
    assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /^"IBM Plex Sans"/);
    const bodyColours = () => page.evaluate(() => { const cs = getComputedStyle(document.body); return [cs.backgroundColor, cs.color]; });
    assert.deepEqual(await bodyColours(), ["rgb(244, 242, 248)", "rgb(21, 19, 88)"], "Zephyr light follows the device");
    await page.locator("#aboutBtn").click();
    assert.equal(await page.locator("#aboutDialog").evaluate(d => d.open), true);
    assert.match(await page.locator("#aboutEngines").innerText(), /Beryl 1\.1[\s\S]*Heliodor 1\.0[\s\S]*Goshenite 1\.0[\s\S]*ZL Retina 0\.1\.0/);
    await page.locator("#aboutPalette").selectOption("harukaze");
    await page.locator("#aboutAppearance").selectOption("dark");
    assert.deepEqual(await bodyColours(), ["rgb(66, 76, 151)", "rgb(244, 243, 248)"], "Harukaze dark");
    await page.reload();
    assert.deepEqual(await bodyColours(), ["rgb(66, 76, 151)", "rgb(244, 243, 248)"], "the theme is remembered");
    await page.locator("#aboutBtn").click();
    assert.equal(await page.locator("#aboutAppearance").inputValue(), "dark");
    await page.locator("#aboutPalette").selectOption("zephyr");
    await page.locator("#aboutAppearance").selectOption("device");
    assert.deepEqual(await bodyColours(), ["rgb(244, 242, 248)", "rgb(21, 19, 88)"]);
    await page.locator(".about-done").click();
    assert.equal(await page.locator("#aboutDialog").evaluate(d => d.open), false);

    // Genius comes first; Clinical Study is gone.
    assert.deepEqual(await page.locator(".view-tabs [role=tab]").allTextContents(), ["Genius", "Showcase", "Tools"]);
    assert.equal(await page.locator("#geniusExamView").isVisible(), true);
    assert.deepEqual(await page.locator(".genius-views [role=tab]").allTextContents(), ["Exam", "Follow-ups", "Learning"]);

    // Clinical Study cases move into Goshenite once, as blind exams; the old store stays as a backup.
    await page.evaluate(legacy => {
      localStorage.setItem("project-dioptra-cases-v1", JSON.stringify(legacy));
      localStorage.removeItem("oculi-cases-migrated");
      localStorage.removeItem("oculi-cases-v1");
    }, LEGACY);
    await page.reload();
    await page.locator("#toast").filter({ hasText: /Moved 1 Clinical Study case into Goshenite\./ }).waitFor();
    await page.locator("#geniusLearnTab").click();
    assert.equal(await page.locator("#geniusLearnView").isVisible(), true);
    assert.equal(await page.locator("#geniusExamView").isVisible(), false);
    assert.equal(await page.locator("#learnCases").innerText(), "1");
    assert.equal(await page.locator("#learnStatus").innerText(), "Learning · 1 of 20 cases");
    const standings = () => page.locator("#learnEngines tbody tr").evaluateAll(rows => rows.map(r => [...r.cells].map(c => c.textContent)));
    const first = await standings();
    assert.deepEqual(first.map(r => [r[0], r[1]]), [["Beryl 1.1", "1"], ["Heliodor 1.0", "1"], ["Goshenite 1.0", "0"]], "blind exams score both engines");
    await page.reload();
    await page.locator("#geniusLearnTab").click();
    assert.equal(await page.locator("#learnCases").innerText(), "1", "migration runs once");
    assert.ok(await page.evaluate(() => localStorage.getItem("project-dioptra-cases-v1")), "the old store is kept");
    // Delete All Cases asks first.
    await page.locator("#learnDelete").click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await page.locator("#learnCases").innerText(), "1");
    await page.locator("#learnDelete").click();
    await page.getByRole("button", { name: "Delete All Cases", exact: true }).click();
    await page.waitForFunction(() => document.getElementById("learnCases").textContent === "0");
    assert.deepEqual((await standings()).map(r => r[1]), ["0", "0", "0"]);
    await page.locator("#geniusExamTab").click();

    assert.equal(await page.locator("#geniusPanel h1").innerText(), "Genius");
    assert.match(await page.locator("#geniusPanel .title-sub").innerText(), /^Visual assessment and guided refraction\.$/);
    const geniusSubmit = () => page.locator("#geniusForm button[type=submit]").click();
    await geniusSubmit();
    assert.match(await page.locator("#geniusError").innerText(), /age from 1 to 120/i);
    // A birthdate fills in the age.
    const birth = await page.evaluate(() => { const d = new Date(); d.setFullYear(d.getFullYear() - 30); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); });
    await page.locator("#geniusBirthdate").fill(birth);
    assert.equal(await page.locator("#geniusAge").inputValue(), "30");
    assert.match(await page.locator("#geniusAgeNote").innerText(), /Age 30 from the birthdate/);
    await page.locator("#geniusBirthdate").fill("");
    await page.locator("#geniusAge").fill("42");

    // Warning signs and age stop Genius before any proposal.
    await page.locator("label:has(#geniusFlashes)").click();
    await geniusSubmit();
    assert.equal(await page.locator("#geniusStop").isVisible(), true);
    assert.equal(await page.locator("#geniusResults").isVisible(), false);
    assert.match(await page.locator("#geniusStopReason").innerText(), /new flashes or floaters/);
    await page.locator("label:has(#geniusFlashes)").click();
    assert.equal(await page.locator("#geniusStop").isVisible(), false, "editing clears the stop");
    await page.locator("#geniusAge").fill("16");
    await geniusSubmit();
    assert.match(await page.locator("#geniusStopReason").innerText(), /for adults/);
    await page.locator("#geniusAge").fill("42");

    // Current glasses are required context; a large change is flagged per eye.
    await geniusSubmit();
    assert.match(await page.locator("#geniusError").innerText(), /wears glasses/);
    await page.getByRole("radio", { name: "Wears glasses", exact: true }).click();
    assert.equal(await page.locator("#geniusGlassesFields").isVisible(), true);
    await geniusSubmit();
    assert.match(await page.locator("#geniusError").innerText(), /current glasses for the right eye/);
    await page.locator("#geniusOdPrevSph").selectOption("1.00");
    await page.locator("#geniusOsPrevSph").selectOption("0.75");
    await page.getByRole("button", { name: "Toggle OS current glasses sphere sign" }).click();
    assert.equal(await page.locator("#geniusOdPrevAx").inputValue(), "0", "blank cylinder is sphere only");
    await geniusSubmit();
    assert.match(await page.locator("#geniusError").innerText(), /bracketed/);
    for (const [id, value] of Object.entries({ geniusOdSelSph: "2.00", geniusOdSelCyl: "1.00", geniusOdSelAx: "180", geniusOsSelSph: "1.00", geniusOsSelCyl: "0.50", geniusOsSelAx: "90" })) {
      await page.locator(`#${id}`).selectOption(value);
    }
    await page.getByRole("button", { name: "Toggle OS selected sphere sign" }).click();
    for (const id of ["geniusDiabetes", "geniusPregnancy", "geniusBlurredVision", "geniusGlare"]) await page.locator(`label:has(#${id})`).click();
    await page.locator("#geniusOtherSymptoms").fill("Halos");
    await geniusSubmit();
    assert.equal(await page.locator("#geniusResults").isVisible(), true, await page.locator("#geniusError").innerText());
    assert.match(await page.locator("#geniusVersion").textContent(), /^Beryl 1\.1$/);
    // Model selection: with no cases yet, Oculi starts with Beryl; Goshenite waits until it has learned.
    assert.equal(await page.locator("#geniusEngine").getAttribute("data-value"), "beryl-v1.1");
    assert.equal(await page.locator("#geniusEngineNote").innerText(), "Chosen by Oculi. It learns from every case you verify.");
    assert.equal(await page.locator("#geniusEngine [data-value='goshenite-v1.0']").isDisabled(), true);
    assert.equal(await page.locator("#geniusEngine [data-value='goshenite-v1.0']").getAttribute("title"), "Learning · 0 of 20 cases");
    assert.equal(await page.locator("#geniusOdRangeRow").isVisible(), false, "no likely range before 8 verified cases");
    assert.equal(await page.locator("#geniusOdResult").innerText(), "−2.25 −1.00 × 180°");
    assert.equal(await page.locator("#geniusOsResult").innerText(), "+0.75 −0.50 × 090°");
    assert.equal(await page.locator("#geniusAddResult").innerText(), "+0.75 D");
    const geniusFlags = await page.locator("#geniusFlags").innerText();
    for (const text of [/Large change from current glasses · OD/, /Refraction may fluctuate/, /Check the ADD at near/, /Repeat readings not entered/]) assert.match(geniusFlags, text);
    assert.doesNotMatch(geniusFlags, /Not indicative|unvalidated|Not clinically validated/, "no validation or card labels among the review notes");
    assert.doesNotMatch(geniusFlags, /Large change from current glasses · OS/);
    assert.doesNotMatch(geniusFlags, /First glasses/);
    assert.equal(await page.locator("#geniusPrescription").isVisible(), false, "no preview before verification");

    // Evaluación visual: with-glasses acuity rows, pre-diagnosis from the ticket, and the comparison.
    assert.equal(await page.locator("#geniusVaDistCcOd").isVisible(), true, "cc rows show for glasses wearers");
    await page.locator("#geniusVaDistScOd").selectOption("20/200");
    await page.locator("#geniusVaDistCcOd").selectOption("20/25");
    assert.equal(await page.locator("#geniusPinholeOd").isDisabled(), true, "Genius: 20/25 with glasses makes OD pinhole redundant");
    assert.equal(await page.locator("#geniusPinholeOs").isEnabled(), true, "Genius pinhole rule is per eye");
    await page.locator("#geniusVaDistCcOd").selectOption("");
    assert.equal(await page.locator("#geniusPinholeOd").isEnabled(), true);
    assert.equal(await page.locator("#geniusResults").isVisible(), true, "acuity entries never invalidate the proposal");
    const dx = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#geniusPrediagnosis input")].map(cb => [cb.dataset.dx, cb.checked])));
    assert.deepEqual(await dx(), { myopia: true, hyperopia: true, astigmatism: true, presbyopia: true, none: false });
    await page.locator("label:has([data-dx=hyperopia])").click();
    assert.equal((await dx()).hyperopia, false, "the assessor can untick a box");
    assert.equal(await page.locator("#geniusResults").isVisible(), true, "pre-diagnosis never invalidates the proposal");
    await page.locator("#geniusCompareBtn").click();
    await page.locator("#geniusCompare").waitFor({ state: "visible", timeout: 30000 });
    assert.match(await page.locator("#geniusCompareCurrentNote").innerText(), /^Current glasses · about \d\.\d\d D out of focus/);
    assert.match(await page.locator("#geniusCompareTrueNote").innerText(), /^Full correction −2\.25 −1\.00 × 180° · in focus/);
    // Edge energy (sharpness) and colour of a rendered panel.
    const measure = id => page.evaluate(id => {
      const c = document.getElementById(id), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let edges = 0, colour = 0;
      for (let i = 4; i < d.length; i += 4) { edges += (d[i + 1] - d[i - 3]) ** 2; colour += Math.abs(d[i] - d[i + 2]); }
      return { edges: edges / (d.length / 4), colour: colour / (d.length / 4) };
    }, id);
    const sharp = await measure("geniusCompareTrue"), blurred = await measure("geniusCompareCurrent");
    assert.ok(sharp.edges > blurred.edges, `the corrected view is sharper: ${sharp.edges} vs ${blurred.edges}`);
    assert.ok(sharp.colour > 10, `Genius' distance view is the colour photo: ${sharp.colour}`);
    assert.equal(await page.locator("#geniusResults").isVisible(), true, "the comparison never invalidates the proposal");
    await page.getByRole("radio", { name: "Near", exact: true }).click();
    await page.locator("#geniusCompareStatus").filter({ hasText: /at 40 cm/ }).waitFor({ timeout: 30000 });
    assert.ok((await measure("geniusCompareTrue")).colour < 4, "near stays the reading chart");

    // Verification in a trial frame is required before the preview.
    const preview = () => page.locator("#geniusPreview").click();
    await preview();
    assert.match(await page.locator("#geniusVerifyError").innerText(), /VA each eye/);
    await page.locator("#geniusVaOd").selectOption("20/20");
    await page.locator("#geniusVaOs").selectOption("20/25");
    assert.equal(await page.locator("#geniusNearRow").isVisible(), true, "near check appears when there is an ADD");
    await preview();
    assert.match(await page.locator("#geniusVerifyError").innerText(), /near vision/);
    await page.getByRole("radio", { name: "Comfortable", exact: true }).click();
    await preview();
    assert.match(await page.locator("#geniusVerifyError").innerText(), /accepted or refined/);
    await page.getByRole("radio", { name: "Refined", exact: true }).click();
    assert.equal(await page.locator("#geniusRefineFields").isVisible(), true);
    assert.equal(await page.locator("#geniusOdRefSph").inputValue(), "2.25", "refinement starts from the proposal");
    assert.equal(await page.locator("#geniusRefAdd").inputValue(), "0.75");
    await page.locator("#geniusOdRefSph").selectOption("2.00");
    await page.getByRole("radio", { name: "Holds line", exact: true }).click();
    await preview();
    assert.match(await page.locator("#geniusVerifyError").innerText(), /Rate the proposal/);
    await page.locator("#geniusRating").getByRole("radio", { name: "4 Minor" }).click();
    await preview();
    assert.equal(await page.locator("#geniusPrescription").isVisible(), true, await page.locator("#geniusVerifyError").innerText());
    for (const [id, value] of Object.entries({
      geniusPrescriptionSphereOd: "−2.00", geniusPrescriptionCylinderOd: "−1.00", geniusPrescriptionAxisOd: "180°",
      geniusPrescriptionSphereOs: "+0.75", geniusPrescriptionCylinderOs: "−0.50", geniusPrescriptionAxisOs: "090°",
      geniusPrescriptionAdd: "+0.75 D", geniusPrescriptionPdDistOd: "—", geniusPrescriptionPdNearOs: "—", geniusPrescriptionVa: "OD 20/20 · OS 20/25",
      geniusPrescriptionAge: "42 years", geniusPrescriptionMedical: "Diabetes, Pregnancy", geniusPrescriptionSymptoms: "Blurred vision, Glare / halos, Halos"
    })) assert.equal(await page.locator(`#${id}`).innerText(), value, id);
    assert.match(await page.locator("#geniusPrescriptionOutcome").innerText(), /Refined in a trial frame · near comfortable · \+0\.25 D holds the line/);
    assert.match(await page.locator("#geniusPrescriptionVersion").innerText(), /^Oculi Model · proposed OD −2\.25 −1\.00 × 180°/);
    assert.equal(await page.locator("#geniusSignatory").innerText(), "Valeria Luxe");
    assert.equal(await page.locator("#geniusLicence").innerText(), "Pending certification");
    assert.doesNotMatch(await page.locator("#geniusPrescription").innerText(), /research prototype/i);
    assert.match(await page.locator("#geniusPrescriptionFlags").innerText(), /Large change from current glasses · OD/);
    assert.match(await page.locator("#geniusPrescription").innerText(), /not indicative of the final product/i);
    assert.doesNotMatch(await page.locator("#geniusPrescription").innerText(), /not a prescription|unvalidated|not clinically validated/i);
    // The card: 90 × 160 mm at true proportions, a lens-type row, and a cover that carries the patient.
    const cardBox = await page.locator("#rxCardInside").boundingBox();
    assert.ok(Math.abs(cardBox.height / cardBox.width - 160 / 90) < 0.01, "card keeps 9 × 16 cm proportions");
    await page.locator("#rxCardInside .rx-lenses label:has([data-lens=Progressive])").click();
    assert.equal(await page.locator("[data-lens=Progressive]").isChecked(), true);
    await page.locator("#geniusPatientName").fill("Preview patient");
    await page.locator("#geniusPrescriptionNotes").fill("Test output only");
    await page.evaluate(() => { window.__geniusPrintCalls = 0; window.print = () => { window.__geniusPrintCalls += 1; }; });
    await page.locator("#geniusPrint").click();
    assert.equal(await page.evaluate(() => window.__geniusPrintCalls), 1, "Genius export opens the system print dialog");
    assert.equal(await page.locator("#geniusPatientNamePrint").innerText(), "Preview patient");
    assert.equal(await page.locator("#geniusPrescriptionNotesPrint").innerText(), "Test output only");
    assert.equal(await page.locator("#rxCoverPatient").innerText(), "Preview patient");
    // Save and Prepare Card keeps the case on this device, never with the name; preparing again updates it.
    const geniusCases = () => page.evaluate(() => OculiCases.list().filter(c => c.source === "genius"));
    let saved = await geniusCases();
    assert.equal(saved.length, 1);
    assert.ok(!JSON.stringify(saved[0]).includes("Preview patient") && !JSON.stringify(saved[0]).includes("Valeria"), "a case never holds a name");
    assert.equal(saved[0].selection.engine, "beryl-v1.1");
    assert.equal(saved[0].selection.overridden, false);
    assert.equal(saved[0].verify.outcome, "refined");
    assert.equal(saved[0].verify.rating, 4);
    assert.deepEqual(saved[0].verify.rx.od, { sphere: -2, cylinder: -1, axis: 180 });
    assert.ok(saved[0].proposals["beryl-v1.1"] && saved[0].proposals["heliodor-v1.0"] && !saved[0].proposals["goshenite-v1.0"]);
    await page.locator("#geniusRating").getByRole("radio", { name: "5 As is" }).click();
    await preview();
    saved = await geniusCases();
    assert.equal(saved.length, 1, "preparing the card again updates the same case");
    assert.equal(saved[0].verify.rating, 5);
    await page.setViewportSize({ width: 320, height: 900 });
    await settle(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Genius has no mobile overflow");
    await page.setViewportSize({ width: 1280, height: 900 });
    await settle(page);
    await page.locator("#geniusVaOs").selectOption("20/20");
    assert.equal(await page.locator("#geniusPrescription").isVisible(), false, "verification edits hide a stale preview");
    await page.locator("#geniusAge").fill("43");
    assert.equal(await page.locator("#geniusResults").isVisible(), false, "editing removes stale Genius output");

    // The next patient: Heliodor has no verified case yet, so model selection tries it. You can switch back.
    await geniusSubmit();
    assert.equal(await page.locator("#geniusEngine").getAttribute("data-value"), "heliodor-v1.0");
    assert.match(await page.locator("#geniusVersion").textContent(), /^Heliodor 1\.0$/);
    assert.equal(await page.locator("#geniusEngineNote").innerText(), "Chosen by Oculi from 1 verified case.");
    await page.locator("#geniusVaOd").selectOption("20/20");
    await page.locator("#geniusEngine").getByRole("radio", { name: "Beryl" }).click();
    assert.match(await page.locator("#geniusVersion").textContent(), /^Beryl 1\.1$/);
    assert.equal(await page.locator("#geniusEngineNote").innerText(), "Your choice. Oculi suggested Heliodor.");
    assert.equal(await page.locator("#geniusVaOd").inputValue(), "", "a different Rx starts verification again");
    await page.locator("#geniusVaOd").selectOption("20/20");
    await page.locator("#geniusVaOs").selectOption("20/20");
    await page.getByRole("radio", { name: "Comfortable", exact: true }).click();
    await page.getByRole("radio", { name: "Accepted", exact: true }).click();
    await page.locator("#geniusRating").getByRole("radio", { name: "5 As is" }).click();
    await preview();
    saved = await geniusCases();
    assert.equal(saved.length, 2);
    assert.deepEqual([saved[1].selection.engine, saved[1].selection.recommended, saved[1].selection.overridden], ["beryl-v1.1", "heliodor-v1.0", true]);

    // Follow-ups: every verified case waits for one; it records tolerance and adaptation.
    await page.locator("#geniusFollowTab").click();
    assert.equal(await page.locator(".follow-up-row").count(), 2);
    assert.equal(await page.locator("#geniusFollowCount").isVisible(), false, "nothing is due before day 7");
    await page.evaluate(() => { const cases = OculiCases.list(); cases[0].savedAt = new Date(Date.now() - 10 * 86400000).toISOString(); localStorage.setItem(OculiCases.KEY, JSON.stringify(cases)); });
    await page.reload();
    assert.equal(await page.locator("#geniusFollowCount").innerText(), "1");
    await page.locator("#geniusFollowTab").click();
    assert.match(await page.locator(".follow-up-row").first().innerText(), /G-\d{4}-\d{2}-\d{2}-001[\s\S]*OD −2\.00 −1\.00 × 180°[\s\S]*Due · day 10/);
    await page.locator(".follow-up-row").first().click();
    assert.match(await page.locator("#followUpMeta").innerText(), /42 years · examined 10 days ago · Beryl 1\.1/);
    await page.locator("#fuSave").click();
    assert.match(await page.locator("#fuError").innerText(), /how the glasses are going/);
    await page.locator("#fuStatus").getByRole("radio", { name: "Tolerated", exact: true }).click();
    assert.equal(await page.locator("#fuAdaptation").isVisible(), true);
    await page.locator("#fuAction").getByRole("radio", { name: "Nothing" }).click();
    await page.locator("#fuMethod").getByRole("radio", { name: "Phone" }).click();
    await page.locator("#fuSave").click();
    assert.match(await page.locator("#fuError").innerText(), /adaptation/);
    await page.locator("#fuAdapt").getByRole("radio", { name: "Adapted", exact: true }).click();
    await page.locator("#fuAdaptDays").fill("30");
    await page.locator("#fuSave").click();
    assert.match(await page.locator("#fuError").innerText(), /0 to 10/);
    await page.locator("#fuAdaptDays").fill("4");
    await page.locator("#fuSave").click();
    await page.locator("#toast").filter({ hasText: /follow-up saved/ }).waitFor();
    assert.equal(await page.locator(".follow-up-row").count(), 1);
    assert.equal(await page.locator("#geniusFollowCount").isVisible(), false);
    const followed = (await geniusCases())[0].followUp;
    assert.deepEqual([followed.tolerance.status, followed.adaptation.status, followed.adaptation.days, followed.method], ["tolerated", "adapted", 4, "telephone"]);
    await page.locator(".follow-up-row").first().click();
    await page.locator("#fuStatus").getByRole("radio", { name: "Glasses not made" }).click();
    assert.equal(await page.locator("#fuAction").isVisible(), false);
    assert.equal(await page.locator("#fuAdaptation").isVisible(), false, "no adaptation without glasses");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    // Learning: what the two cases taught model selection, and the CSV.
    await page.locator("#geniusLearnTab").click();
    assert.equal(await page.locator("#learnCases").innerText(), "2");
    assert.equal(await page.locator("#learnStatus").innerText(), "Learning · 2 of 20 cases");
    assert.equal(await page.locator("#learnAdapt").innerText(), "Needs 3 follow-ups");
    const rows = await standings();
    assert.deepEqual(rows.map(r => r[1]), ["2", "0", "0"], "only the engine used is scored on a Genius case");
    const download = page.waitForEvent("download");
    await page.locator("#learnExport").click();
    const csv = await fs.readFile(await (await download).path(), "utf8");
    const csvRows = csv.trim().split("\n");
    assert.equal(csvRows.length, 3);
    assert.match(csvRows[0], /^case_id,source,saved_at,age,/);
    assert.ok(!csv.includes("Preview patient"));
    await page.locator("#geniusExamTab").click();

    // The ticket scanner fills Genius's own tables, repeats included.
    await page.evaluate(() => {
      DioptraTicketScan.scanImage = async () => DioptraTicketScan.parseTicketText("<R>\n-2.37 -1.12 178 9\n-2.50 -1.00 178 8\n<-2.37 -1.12 178>\n<L>\n+1.37 -0.62 168 9\n<+1.37 -0.62 168>\nPD=62");
    });
    await page.locator("#geniusTicketInput").setInputFiles({ name: "genius.png", mimeType: "image/png", buffer: Buffer.from("stubbed OCR") });
    await page.locator("#geniusScanStatus").filter({ hasText: /Imported/ }).waitFor();
    assert.equal(await page.locator("#geniusOdSelSph").inputValue(), "2.37");
    assert.equal(await page.locator("#geniusOdR2Sph").inputValue(), "2.50");
    assert.equal(await page.locator("#geniusOdR1Q").inputValue(), "9");
    assert.equal(await page.locator("#geniusOsSelSph").getAttribute("data-sign"), "1");
    assert.equal(await page.locator("#geniusPdOdDist").inputValue(), "31", "a ticket's binocular PD starts each eye at half");
    assert.equal(await page.locator("#geniusPdOsDist").inputValue(), "31");
    await page.locator("#geniusReset").click();
    assert.equal(await page.locator("#geniusAge").inputValue(), "");
    assert.equal(await page.locator("#geniusGlassesFields").isVisible(), false);
    await page.locator("#calculatorTab").click();
    assert.deepEqual(await page.locator("#calculatorPanel .calculator-tabs [role=tab]").allTextContents(), ["Vertex", "Spherical Equivalent", "Transposition"]);
    assert.equal(await page.locator("#conversionControls").isVisible(), true);
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.match(await page.locator("#calculatorError").innerText(), /Enter at least one eye/);
    for (const [id, value] of Object.entries({ calcSphere: "-1.50", calcCylinder: "-1.25", calcAxis: "180" })) await page.locator(`#${id}`).fill(value);
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator('[data-calculator-result="conversion"]').first().isVisible(), true);
    assert.equal(await page.locator('[data-calculator-result="transpose"]').first().isVisible(), false);
    assert.equal(await page.locator('[data-calculator-result="se"]').first().isVisible(), false);
    await page.locator("#calculatorSeTab").click();
    assert.equal(await page.locator("#conversionControls").isVisible(), false);
    assert.equal(await page.locator("#vertexControls").isVisible(), false);
    assert.equal(await page.locator("#calculatorResults").isVisible(), false, "tool changes remove stale outputs");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator('[data-calculator-result="se"]').first().isVisible(), true);
    assert.equal(await page.locator("#calcSE").innerText(), "−2.00 D");
    assert.match(await page.locator("#calculatorMath").textContent(), /−2\.125 D/);
    await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedText = text; } } }); });
    await page.locator("#copySE").click();
    assert.equal(await page.evaluate(() => window.copiedText), "-2.00 D");
    await page.locator("#calculatorTransposeTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcTransposed").innerText(), "−2.75 +1.25 × 090°");
    await page.locator("#useTransposed").click();
    assert.equal(await page.locator("#calcSphere").inputValue(), "-2.75");
    assert.equal(await page.locator("#calcTransposed").innerText(), "−1.50 −1.25 × 180°");
    await page.locator("#calcAxis").fill("181");
    assert.equal(await page.locator("#calculatorResults").isVisible(), false, "editing removes stale outputs");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.match(await page.locator("#calculatorError").innerText(), /1° to 180°/);
    await page.locator(".calculator-paste summary").click();
    await page.locator("#calculatorPaste").fill("−2,00 +3,00 × 90");
    await page.locator("#calculatorPasteForm button").click();
    assert.equal(await page.locator("#calcTransposed").innerText(), "+1.00 −3.00 × 180°");
    await page.locator("#calculatorPaste").fill("1 2 x999");
    await page.locator("#calculatorPasteForm button").click();
    assert.match(await page.locator("#calculatorPasteError").innerText(), /1° to 180°/);
    assert.equal(await page.locator("#calcSphere").inputValue(), "-2.00", "invalid paste never partially applies");
    await page.locator("#calculatorSeTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcSE").innerText(), "−0.50 D");
    await page.locator("#copySE").click();
    assert.equal(await page.evaluate(() => window.copiedText), "-0.50 D");
    await page.locator("#calculatorTransposeTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("Denied"); }; });
    await page.locator("#copyTransposed").click();
    await page.locator("#calculatorStatus").filter({ hasText: /Clipboard unavailable/ }).waitFor();
    await page.locator("#calculatorTab").focus();
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.locator("#showcaseTab").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.locator("#geniusTab").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.locator("#calculatorTab").getAttribute("aria-selected"), "true", "arrow keys wrap round the three workspaces");
    await page.locator("#geniusTab").focus();
    await page.keyboard.press("End");
    assert.equal(await page.locator("#calcSphere").inputValue(), "-2.00", "switching workspaces keeps calculator inputs");
    assert.equal(await page.locator("#calcSE").innerText(), "−0.50 D");

    await page.locator("#calculatorConversionTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    await page.locator("#calcSphereOs").fill("6");
    await page.locator("#calcCylinderOs").fill("0");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcVertexOs").innerText(), "+6.47 DS");
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await settle(page);
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const calcOverflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth,
          over: [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 1)
            .map(e => `${e.tagName}#${e.id}.${String(e.className).split(" ")[0]}:${Math.round(e.getBoundingClientRect().right)}`).slice(0, 8) }));
        assert.ok(calcOverflow.scroll <= width, `${colorScheme} calculator overflow at ${width}: ${JSON.stringify(calcOverflow)}`);
        if (process.env.DIOPTRA_SCREENSHOT_DIR && width !== 320) {
          await page.locator(".calculator-paste summary").evaluate(el => { el.parentElement.open = false; });
          await page.screenshot({ path: path.join(process.env.DIOPTRA_SCREENSHOT_DIR, `calculator-${colorScheme}-${width}.png`), fullPage: true });
        }
      }
    }
    await page.locator("#calcSphere").fill("-10");
    await page.locator("#calcCylinder").fill("0");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcVertex").innerText(), "−8.93 DS");
    assert.match(await page.locator("#calcVertexPlanes").innerText(), /12 mm → 0 mm/);
    assert.equal(await page.locator("#vertexAlreadyHint").count(), 0, "over-explanatory calculator copy was removed");
    assert.equal(await page.locator("#calcToVertex").getAttribute("readonly"), "");
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copiedText = text; }; });
    await page.locator("#copyBothVertex").click();
    assert.match(await page.evaluate(() => window.copiedText), /Right eye · OD: -8.93 DS\nLeft eye · OS: \+6.47 DS/);
    await page.locator("#calcConversion").selectOption("contactsToSpectacles");
    assert.equal(await page.locator("#calculatorResults").isVisible(), false);
    assert.equal(await page.locator("#calcFromVertex").inputValue(), "0");
    assert.equal(await page.locator("#calcFromVertex").getAttribute("readonly"), "");
    assert.equal(await page.locator("#calcToVertex").inputValue(), "12");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcVertex").innerText(), "−11.36 DS");
    assert.equal(await page.locator("#calcVertexOs").innerText(), "+5.60 DS");
    assert.match(await page.locator("#calcVertexTitle").innerText(), /Spectacle-plane/i);
    await page.locator("#calcConversion").selectOption("custom");
    await page.locator("#calcFromVertex").fill("0");
    assert.equal(await page.locator("#calculatorResults").isVisible(), false);
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcVertex").innerText(), "−10.00 DS");
    assert.match(await page.locator("#calcVertexContext").innerText(), /no compensation/i);
    await page.locator("#calcToVertex").fill("12");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcVertex").innerText(), "−11.36 DS");
    await page.locator("#calcToVertex").fill("26");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.match(await page.locator("#calculatorError").innerText(), /0 to 25 mm/);
    assert.equal(await page.locator("#calculatorResults").isVisible(), false);
    await page.locator("#calcAxisOs").fill("181");
    await page.locator("#calcCylinderOs").fill("-1");
    await page.locator("#calcToVertex").fill("12");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.match(await page.locator("#calculatorError").innerText(), /Left eye · OS:.*1° to 180°/);
    assert.equal(await page.locator("#calculatorResults").isVisible(), false);
    await page.locator("#calculatorReset").click();
    assert.equal(await page.locator("#calcConversion").inputValue(), "spectaclesToContacts");
    assert.equal(await page.locator("#calcSphereOs").inputValue(), "");
    // OS-only, toric second meridian above 4 D and no automatic spherical-equivalent substitution.
    await page.locator("#calcSphereOs").fill("-2.75");
    await page.locator("#calcCylinderOs").fill("-2");
    await page.locator("#calcAxisOs").fill("180");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcEyeResults").isVisible(), false);
    assert.equal(await page.locator("#calcVertexOs").innerText(), "−2.66 −1.83 × 180°");
    assert.match(await page.locator("#calcVertexContextOs").innerText(), /At least one principal meridian/);
    await page.locator("#calculatorTransposeTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    await page.locator("#useTransposedOs").click();
    assert.equal(await page.locator("#calcSphereOs").inputValue(), "-4.75");
    await page.locator("#calculatorReset").click();
    assert.equal(await page.locator("#calcFromVertex").inputValue(), "12");
    assert.equal(await page.locator("#calcToVertex").inputValue(), "0");
    assert.equal(await page.locator("#calcSphere").inputValue(), "");
    assert.equal(await page.locator("#calculatorResults").isVisible(), false);
    await page.locator("#calcSphere").fill("1.13");
    await page.locator("#calcCylinder").fill("0");
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcTransposed").innerText(), "+1.13 DS");
    await page.locator("#calculatorSeTab").click();
    await page.locator("#calculatorForm button[type=submit]").click();
    assert.equal(await page.locator("#calcSE").innerText(), "+1.25 D");
    // Genius axis rules: a zero cylinder means sphere only, and a new cylinder asks for its axis.
    await page.locator("#geniusTab").click();
    await page.locator("#geniusOdSelCyl").selectOption("0.25");
    assert.equal(await page.locator("#geniusOdSelAx").isEnabled(), true);
    assert.equal(await page.locator("#geniusOdSelAx").inputValue(), "");
    await page.locator("#geniusOdSelAx").selectOption("180");
    await page.locator("#geniusOdSelCyl").selectOption("0.00");
    assert.equal(await page.locator("#geniusOdSelAx").inputValue(), "0");
    assert.equal(await page.locator("#geniusOdSelAx").isDisabled(), true);
    await page.locator("#geniusOdSelCyl").selectOption("");
    assert.equal(await page.locator("#geniusOdSelAx").isEnabled(), true);
    assert.equal(await page.locator("#geniusOdSelAx").inputValue(), "");

    // Every Genius view, light and dark, from 320 px to desktop.
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      for (const [tab, name] of [["#geniusExamTab", "exam"], ["#geniusFollowTab", "follow-ups"], ["#geniusLearnTab", "learning"]]) {
        await page.locator(tab).click();
        for (const width of [320, 390, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await settle(page);
          const overflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth,
            over: [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().width && e.getBoundingClientRect().right > innerWidth + 1)
              .map(e => `${e.tagName}#${e.id}.${String(e.className).split(" ")[0]}:${Math.round(e.getBoundingClientRect().right)}`).slice(0, 8) }));
          assert.ok(overflow.scroll <= width, `${colorScheme} Genius ${name} overflow at ${width}: ${JSON.stringify(overflow)}`);
          if (process.env.DIOPTRA_SCREENSHOT_DIR && width !== 320) await page.screenshot({ path: path.join(process.env.DIOPTRA_SCREENSHOT_DIR, `genius-${name}-${colorScheme}-${width}.png`), fullPage: true });
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log("PASS: Genius with model selection, saved cases, follow-ups and learning; Clinical Study migration; Tools and layouts");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
