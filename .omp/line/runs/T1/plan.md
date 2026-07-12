# T1 implementation plan

## Approach
1. Map the existing engine environment flow, factor contracts, risk calculation, store transitions, data-provider status patterns, and Environment UI.
2. Add a single `EnvironmentField` contract with constant and Open-Meteo forecast implementations. Build a dynamic edge-inclusive ~3 km lattice (maximum 100 points), one batched request, strict units/shape/location validation, timeout handling, per-tick coarse temporal resolution, and allocation-free bilinear source sampling with circular wind interpolation.
3. Make `SimulationEngine.step()` own field resolution and source-local sampling, reuse one local sample for every neighbor attempt, and track the highest-risk active source during that pass with scalar scoring and reusable storage. Fall back to grid-center representative weather when no fire is active.
4. Update Zustand orchestration so fetch success atomically activates LIVE, failures preserve active/display state, edits freeze the displayed values into MANUAL, reset rewinds forecast time, and rebuilds invalidate LIVE. Update panel controls, status, errors, labels, and provenance.
5. Add focused provider/interpolation, engine behavior/determinism, and supported store-transition tests; run only those focused tests.
6. After behavior is verified, update source wiring/provenance and write decision/handoff artifacts, then commit all task files.

## Expected files
- `src/engine/data/openMeteo.ts`, `src/engine/data/sources.ts`
- `src/engine/types.ts`, `src/engine/engine.ts`, `src/engine/factors.ts`
- `src/engine/factors/wind.ts`, `src/engine/factors/moisture.ts`, `src/engine/risk.ts`
- `src/state/store.ts`, `src/ui/panels/EnvironmentPanel.tsx`
- Focused tests in `src/engine/__tests__/` (and store tests only if the repository has an established convention)

## Focused test plan
- Dynamic lattice geometry/cap, one batched URL and required parameters/units.
- Strict valid, malformed, unit-mismatched, and partial batch parsing; timeout/non-destructive fetch orchestration.
- Linear temporal/spatial interpolation, circular direction wrap, coordinate and horizon clamping.
- Manual constant-field deterministic equivalence and simultaneous source-local spatial divergence.
- Representative active-front vs grid-center behavior, reset/edit/rebuild transitions, and hot-path behavior through observable call counts/object reuse where supported.
