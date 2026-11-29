# Goshenite and model selection

From 29 November 2026, Genius is the whole loop: **Assess → Propose → Verify**, then a follow-up. Clinical Study is retired. Every verified case is kept on the device (never the patient's name), and it teaches two things: **Goshenite**, the learned engine, and **model selection**, which decides which engine proposes.

Everything below is rebuilt from the saved cases each time they change. No model is stored, so deleting a case removes its influence completely.

## The case

`js/cases.js` keeps each case in `localStorage` under `oculi-cases-v1`, schema `oculi-case-1`:

| Field | Holds |
|---|---|
| `input` | The engine input: age, instrument, near working distance, and the autorefractor ticket per eye |
| `context` | Symptoms and medical background, as ticked |
| `proposals` | What each engine proposed: Beryl 1.1, Heliodor 1.0, and Goshenite 1.0 when it was eligible |
| `selection` | The engine used, the one model selection recommended, and whether you overrode it |
| `verify` | VA through the proposal (OD, OS, OU), near comfort, the +0.25 D test, accepted or refined, the final Rx, and your 1–5 rating |
| `followUp` | Days since the exam, method, note, tolerance (status and action) and adaptation (adapted, still adapting or gave up, with the days it took) |

The patient's name and the card's notes are never saved. Cases can be exported as CSV, or deleted, from **Genius → Learning**.

### Clinical Study migration

On the first visit after the update, `migrate()` converts each Clinical Study record once. It reruns Beryl 1.1 and Heliodor 1.0 on the record's input and keeps:

- its final Rx and final VA;
- the rating;
- the tolerance follow-up.

These become **blind** cases, because the Rx was found without seeing a prediction. Records that can't be read are skipped. The old store (`project-dioptra-cases-v1`) is left untouched as a backup, and `tools/legacy-study-export.js` still writes its CSV formats for `tools/fit-offsets.js`.

## Goshenite 1.0

Goshenite is **Beryl 1.1 plus a learned correction**.

- **Model.** Three weighted recursive-least-squares models, ported from ZLOnline, predict how far the final Rx sits from Beryl's proposal. Each predicts one power vector (M, J0, J45) per eye.
- **Features.** Beryl's proposal (M/4, J0, J45), age ((age − 45)/20), and a constant.
- **Prior.** Ridge 4, so before any case every coefficient is 0 ± 0.5 D.
- **Forgetting.** 0.999, which slowly favours recent cases.
- **Weights.** Each eye counts as one repeatable refraction, with a noise variance of (0.25 D)². That weight is scaled by how much the final Rx can be trusted:
  - **Visual acuity** — 1 at 20/25 or better, 0.6 from 20/40, 0.3 below. For Genius cases, the VA was measured through the proposal, so it only counts when that proposal was accepted.
  - **Tolerance** — tolerated 1, minor symptoms 0.7, not tolerated 0.15, not worn 0.4.
  - **Adaptation** — adapted 1, still adapting 0.8, gave up 0.25.
- **Cap.** The correction is capped at ±0.75 D in M and ±0.5 D in each J. Goshenite never strays further than that from Beryl.
- **Rounding.** Sphere and cylinder to the nearest 0.25 D, axis to 1°. The ADD and review notes stay Beryl's.
- **When it proposes.** Only once it has learned from **20** verified cases. Until then the Goshenite button is disabled and shows how far along it is.

## Model selection

A UCB1 bandit, ported from ZLBandit, chooses between Beryl 1.1, Heliodor 1.0 and, once eligible, Goshenite 1.0. It replays every case in order, and each case scores some engines:

- **Blind cases (Clinical Study)** score every engine by its agreement with the final Rx. Agreement is 1 at a perfect match and 0 at 0.75 D apart (power-vector distance), averaged over both eyes. Goshenite's proposal here is its prediction before it learned from that case.
- **Genius cases** score only the engine actually used. A final Rx refined from one engine's proposal leans towards that engine, so it says little about the others. The score is the mean of the signals the case has:
  - agreement with the final Rx (1 when accepted as proposed);
  - VA through the proposal, capped at 1;
  - your rating, (rating − 1)/4;
  - tolerance and adaptation, only when the proposal was accepted, because otherwise the patient wore a different Rx.

UCB1 tries an engine that has no score yet before any other, then prefers the best mean score, plus an exploration term that shrinks as cases accumulate. Ties go to Beryl, then Heliodor. You can switch engines on any case. Your choice is recorded, and the case scores the engine you used.

**Learning** shows each engine's case count, mean score and share of eyes within 0.25 D, all over the cases it was scored on.

## Likely range

Each engine's recent errors (the final Rx minus its proposal, up to the last 120 eyes it was scored on) are fitted with a Gaussian process, ported from ZLGp:

- Matérn 5/2 kernel with automatic relevance on the same features, normalised inputs.
- Measurement noise variance 0.02.
- 20 evaluations of the likelihood search.

For each eye, its predicted variance in M, J0 and J45 is propagated to sphere, cylinder and axis by first-order propagation (ZLUncertainty). The axis is unwrapped around the proposal's own axis.

The row shows the **80 % range**, rounded up to 0.25 D, and the axis only when the cylinder is 0.50 D or more. It appears once that engine has 16 scored eyes (8 cases).

## Adaptation

Days to adapt form a Kaplan–Meier curve (ZLSurvival). "Adapted" is the event. "Still adapting" and "gave up" are censored at the follow-up day. Learning shows the median once there are three follow-ups and half of them have adapted.

## Rules

- Tolerance, adaptation, VA and the rating are labels and weights, never inputs to a proposal.
- Proposals still go through the trial frame: Verify is required before a card, and the optometrist has the final say.
- Model selection and Goshenite only change *which* proposal you see first. The engines' frozen rules are untouched (`tests/v0.2-freeze.test.js` and the parity tests still guard them).
- Ports are checked against the Python packages: `tests/zl-learning.test.js` and `tests/zl-perception.test.js`.
