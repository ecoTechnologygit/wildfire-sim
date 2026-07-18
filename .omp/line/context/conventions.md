# Conventions

Patterns builders MUST follow in this repo. Maintained by the line orchestrator.
Keep under ~150 lines; compact, don't accumulate.

- Environment inputs use one `EnvironmentField` path: MANUAL is constant; LIVE fields resolve coarse time samples once per tick and `sampleInto` reusable source-local storage once per burning cell. Keep simulation progression engine-owned and factor hot paths allocation-free.
- External multi-location data is fail-closed: validate complete timelines, units, one-to-one coordinate assignment, and all batch members before activating a field; failed fetches never replace active inputs.
- Raster providers stage and validate complete target arrays before one atomic install. Derive geometry from validated raw affine metadata; reject unsupported transforms before raster reads rather than trusting mutually derived convenience accessors.
- New engine generations are unrunnable until every configured provider/factor settles. Guard behavior in store/engine methods as well as controls; stale generation callbacks never mutate current state.
- Dedicated app modes (distinct from live play/pause) toggle from StatusBar, swap the PlaybackBar slot for a mode-specific bar, suspend global hotkeys (Space/S/R) while active, keep rail panels read-only context, and invalidate/exit automatically on generation swap via the store's single `watch()` publish path — never fight the private/published/superseded generation lifecycle. Established by Ensemble mode (T12); reused by Detections mode (T13).
- Tests covering a surface with a known future redesign (e.g. a rendering/encoding mechanism) assert observable content (pixel bytes, counters) cross-checked against a live call to the real primitive — never hardcoded literal values or internal call-shape/argument assertions on the mechanism being redesigned. Prove the guard actually catches the regression via mutation testing (flip the invariant, confirm tests fail, revert). Established by T18's fire-layer invariant suite, written to survive T17's future upload/texel redesign untouched.
