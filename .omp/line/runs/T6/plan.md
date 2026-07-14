# T6 implementation plan

## Approach

1. Trace the existing engine lifecycle, provider readiness conventions, Rothermel result, deterministic RNG, rendering, store, and focused test patterns before changing public contracts.
2. Expose a typed SI Byram fireline intensity from the existing Rothermel calculation only; use it as the single physical emission input.
3. Add a dedicated, deterministic spotting proposal module and RNG stream. Implement the documented Douglas-fir emission rate, a Poisson count sampler, Albini maximum-distance ceiling, and RandomFront conditional truncated-lognormal transport with the required physical constants and provenance disclosure.
4. Add LF2024 EVT as a mandatory LANDFIRE companion raster beside FBFM40 using the established `exportImage`/GeoTIFF mapping convention. Validate native resolution, signed-16-bit samples, nodata, georeferencing, complete coverage, and immutable official Douglas-fir group-level eligibility.
5. Refactor ticks into frozen-frontier proposal and one-time commit phases. Track local/ember/both attribution, keep local-only behavior unchanged whenever spotting is disabled or unavailable, and use a 4,096-slot typed-array ember-event ring.
6. Connect store, controls, status/legend, map attribution, and bounded diagnostics to the same provider/engine state. Surface mandatory `GROUP-LEVEL ELIGIBILITY` and `RESEARCH-ONLY · SPHERICAL-PROXY` statements everywhere required.
7. Add focused test coverage for physical vectors/boundaries, provider validation, proposal semantics and invariance, ring overwrite, fallback behavior, and UI/state contracts. Run only affected Vitest files.

## Candidate files

- `src/engine/rothermel.ts`, `src/engine/types.ts`, `src/engine/grid.ts`, `src/engine/engine.ts`, `src/engine/rng.ts`, `src/engine/factors.ts`
- `src/engine/data/landfire.ts`, `src/engine/data/providers.ts`, `src/engine/data/sources.ts`, and a focused EVT/spotting module only where existing conventions require it
- `src/state/store.ts`, `src/ui/fireLayer.ts`, `src/ui/Legend.tsx`, `src/ui/StatusBar.tsx`, `src/ui/panels/SimulationPanel.tsx`
- matching focused engine, state, and UI tests
- `.omp/line/runs/T6/{plan,decision,handoff}.md`

## Verification plan

- Physical reference and boundary tests: Byram units, emission lambda/Poisson vectors, Albini and RandomFront vectors/truncation/caps/disclosures.
- Provider tests: LF2024 request, GeoTIFF/georeference/type/nodata/coverage failures, immutable official allowlist, and uncalibrated classes.
- Integration tests: disabled/unavailable local preservation, source/target gates, barrier overflight, frozen tick/no cascade, local/ember/both attribution, replay and traversal-order invariance, fixed-cap ring overwrite.
- State/UI tests: spotting readiness/error/toggle, disclosure and provenance text, coverage, attribution rendering, and existing fire-state precedence.
