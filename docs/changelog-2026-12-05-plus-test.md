# 2026-12-05 — Plus test at +0.50 D

The plus check in Genius → Verify now uses +0.50 D over both eyes instead of +0.25 D: +0.25 D was too small a step to tell a held line from a blurred one.

- The Verify row reads "+0.50 D over both eyes", and the prescription card's outcome line reads "+0.50 D holds the line" or "+0.50 D blurs".
- Saved cases still store the answer as `held` or `blurred`. Cases saved before 2026-12-05 were answered at +0.25 D, and cases from this date on at +0.50 D; split them by `savedAt` when reading the plus test.
- The Goshenite learning notes name the +0.50 D test. The v1.0 Beryl notes and the engine-transition notes are left as written: they describe the +0.25 D protocol and data of their time.
- Service worker cache bumped to `oculi-goshenite-4` so installed copies pick up the change.
