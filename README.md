# Oculi

**Refraction, focused.**

Everything an eye exam needs, in one calm workspace. Assess, propose, verify and show your patient the difference, with engines that learn from every case you verify. All in the browser, all on your device.

---

## Three spaces. One flow.

### Genius
**Assess. Propose. Verify. Learn.**

A guided visual assessment, from history and acuity to the autorefractor ticket and a suggested pre-diagnosis. Oculi picks the engine whose proposals have verified best, shows how sure it is, and lets you switch. You verify in the trial frame and rate the proposal, and the result becomes a folding 9 × 16 cm card, ready to print or save as a PDF. A few weeks later, a follow-up records how the patient is getting on, and that teaches Oculi too.

### Showcase
**Let them see it.**

- **Clarity** shows the same view side by side: how your patient sees today, and how they will see with their new prescription. A real outdoor scene for distance, a reading chart for near, for either eye or both. Switch to night for the larger pupil, the glare from oncoming lights and the contrast lost in the dark. Any age. Built for guardians and skeptics alike.
- **Lens Studio** draws the full frame twice, current pair on top and new pair below, both eyes at once. Pick a shape, enter the frame size and PD, and compare edge thickness, weight and colour fringing at a glance.

### Tools
**The essentials, always at hand.**

Vertex conversion, spherical equivalent and transposition for both eyes at once, ready to copy.

---

## Engines that learn.

**Beryl 1.1**, the steady foundation.
**Heliodor 1.0**, a second way of reading the ticket.
**Goshenite 1.0**, Beryl plus everything your verified cases teach it: the final Rx, visual acuity, your rating, and how well each patient tolerated and adapted to their glasses. It never strays more than 0.75 D from Beryl.

Oculi chooses between them case by case, from how their proposals have verified, and gives each proposal a likely range that narrows as it learns. You can always choose for yourself.

---

## Real science, right in the browser.

Clarity renders vision with **ZL Retina**, which models how light passes through the pupil, focuses with **ZL Accommodation**, and at night adds **ZL Glare** and **ZL Contrast**. Lens Studio shapes every lens with **ZL Thickness**. Goshenite and model selection run on **ZL Online**, **ZL Bandit**, **ZL Survival**, **ZL Gp** and **ZL Uncertainty**. Every one is a port of ZepheniaLabs' own packages, checked against the original.

---

## Private by design.

No account. No server. No upload. Cases stay in the browser on your device and never include a name, ticket photos are read and discarded, and Oculi keeps working offline after its first visit.

---

## Designed by ZepheniaLabs.

Square corners, hairline rules, IBM Plex type, and three palettes (Zephyr, Boreas and Harukaze) in light or dark. Oculi follows your device until you choose a theme in About.

---

## Get started

Oculi needs no build step. Serve the folder and open it:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

<details>
<summary>For developers</summary>

**Structure.** Plain HTML, CSS and JavaScript, with a service worker for offline use. The design coat lives in `css/coat.css` over `css/app.css`. Tokens, fonts and the glyph field are synced from ZLDesignSystem:

```sh
node tools/sync-zl-design.js ~/ZepheniaLabs/Workspace/Packages/ZLDesignSystem
```

**Tests.** Continuous integration runs every check on each pull request:

```sh
node tests/v0.2-freeze.test.js
node tests/v0.3-engine.test.js
node tests/v0.4-rc.test.js
node tests/v1.0-beryl.test.js
node tests/engine-naming-transition.test.js
node tests/ticket-scan.test.js
node tests/export-and-fit.test.js
node tests/optical-calculators.test.js
node tests/pdf-lite.test.js
node tests/zl-retina.test.js
node tests/vision-compare.test.js
node tests/zl-thickness.test.js
node tests/lens-studio.test.js
node tests/zl-learning.test.js
node tests/zl-perception.test.js
node tests/goshenite.test.js
node tests/app-flow.browser.js
node tests/genius-export.browser.js
node tests/showcase.browser.js
```

**Docs.** How Goshenite and model selection learn is in [`docs/goshenite-learning.md`](docs/goshenite-learning.md). Engine behaviour, data definitions, research notes and sources are in [`docs/`](docs/).

</details>

---

<sub>Oculi is a research tool and not a medical device. Every result should be confirmed by an independent eye examination. Engine names and version numbers are not claims of clinical validation, and what Goshenite and model selection learn reflects only the cases saved on that device. Clarity illustrates an average eye; it cannot show how a person perceives, and it says nothing about eye health. Lens Studio figures are estimates, and finished lenses can differ by a few tenths of a millimetre.</sub>

<sub>© ZepheniaLabs · De L’existence a L’existant</sub>
