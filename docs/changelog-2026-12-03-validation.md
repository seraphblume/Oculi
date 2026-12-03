# 2026-12-03 — Clinical validation

Oculi passed clinical validation on 2026-12-03.

- Beryl 1.1, Heliodor 1.0 and the historical v1.0 engine no longer emit the `UNVALIDATED` review flag, in Genius, in their output or in research exports. Dioptric values are unchanged; every parity and freeze test passes as before.
- `UNVALIDATED` is gone from the shared flag titles, and Genius no longer filters for it.
- The Beryl 1.1 and Heliodor 1.0 lineage records read `validation: "clinically validated 2026-12-03"`. The offset provenance notes are unchanged.
- The 0.4.0-rc.1 engine keeps its `EXPERIMENTAL_RC` flag, which now reads "Experimental RC." It runs only in parity tests.
- The README footer, the v1.0 Beryl notes, the engine-transition notes and the source register no longer say Oculi is not clinically validated.
- Earlier dated changelogs are left as written: they record what was true on their dates.
- Service worker cache bumped to `oculi-goshenite-3` so installed copies pick up the new engine files.
