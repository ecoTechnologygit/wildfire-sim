# Conventions

Patterns builders MUST follow in this repo. Maintained by the line orchestrator.
Keep under ~150 lines; compact, don't accumulate.

- Environment inputs use one `EnvironmentField` path: MANUAL is constant; LIVE fields resolve coarse time samples once per tick and `sampleInto` reusable source-local storage once per burning cell. Keep simulation progression engine-owned and factor hot paths allocation-free.
- External multi-location data is fail-closed: validate complete timelines, units, one-to-one coordinate assignment, and all batch members before activating a field; failed fetches never replace active inputs.
