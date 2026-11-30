# Goshenite learns — 29 November 2026

## Genius is the whole loop

- **Clinical Study is removed.** Genius comes first and has three views: Exam, Follow-ups and Learning.
- **Assess → Propose → Verify** as before. Propose now shows:
  - the engine;
  - a switch to choose another;
  - a note on how it was chosen;
  - a likely range per eye.
- **Verify** adds your 1–5 rating. **Save and Prepare Card** saves the case on this device (never the name). Preparing the card again updates the same case.
- **Follow-ups** lists every verified case until it has a follow-up, and marks those due from day 7. The follow-up asks for tolerance (as before) and now adaptation: adapted (with the days it took), still adapting, or gave up.
- **Learning** shows:
  - Goshenite's status and how many cases it has learned from;
  - how fast patients adapt;
  - each engine's cases, score and share within 0.25 D.

  It also holds CSV export and Delete All Cases, which asks first.
- **Migration.** Clinical Study cases move into Goshenite once, as blind exams, with a notice. The old store stays as a backup, and `tools/legacy-study-export.js` keeps its CSV formats for `tools/fit-offsets.js`.

See [`goshenite-learning.md`](goshenite-learning.md) for how the learning works.

## New ports from the studio's packages

Each port is checked against its Python package.

- `js/zl-learning.js`
  - **ZLBandit 0.1.0** — UCB1 and LinUCB with pending decisions.
  - **ZLOnline 0.1.0** — weighted RLS.
  - **ZLSurvival 0.1.1** — Kaplan–Meier with Greenwood intervals.
- `js/zl-confidence.js`
  - **ZLGp 0.1.0** — exact GP with RBF and Matérn kernels, and the likelihood search.
  - **ZLUncertainty 0.1.0** — first-order propagation.
- `js/zl-perception.js`
  - **ZLAccommodation 0.1.0** — the stimulus–response line.
  - **ZLContrast 0.1.0** — Barten pupil, retinal illuminance and neural sensitivity.
  - **ZLGlare 0.1.0** — the CIE 146 general equation, its pixel kernel, the scattered fraction and the glare image.

## Clarity

- **Focusing follows ZLAccommodation's stimulus–response line**, with resting focus 0.5 D, gain 0.9, and an amplitude by age from Hofstetter's rule. A reader shows a small lag at 40 cm (0.20 D at 30). A corrected eye stays in focus at distance. This applies to Genius' comparison too.
- **Light: Day or Night.** Night renders a real night photo, a rail line between avenues with street lamps and traffic. The photo clips its lights, so they are rebuilt from a light map found in the full-resolution original, with far more energy than a screen can show. The scene is taken to continue past the frame, so glare washes a lit scene out instead of dimming it:
  - **Pupil.** Set by Barten's formula at the scene's luminance (6.3 mm at 1 cd/m²).
  - **Defocus.** Taken through that pupil, in linear light, so the lights keep their energy.
  - **Glare.** The CIE disability-glare veil for the patient's age and the chosen iris (dark, brown or light).
  - **Dim light.** Barten's night-over-day sensitivity removes the contrast lost in dim light.
  - **Display.** Shown with a mesopic loss of colour.

  Near at night is the reading chart under dim room light. If the night photo can't load, a drawn road stands in.
- **Fix: a quick change of eye, view or light is no longer dropped.** It used to be ignored if the previous view was still rendering.

## Other changes

- `js/app.js` and `js/storage.js` are gone. The shared controls live in `js/ui.js`.
- About lists the new packages.
- The service-worker cache is now `oculi-goshenite-1`.
- CI runs the three new test files.
