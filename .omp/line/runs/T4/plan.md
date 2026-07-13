# T4 rework #1 plan

## Approach
1. Port the selected FireLab NFDRS4 `DeadFuelMoisture` Nelson stick model faithfully from the cited upstream C++ implementation, preserving stick parameters, radial heat/moisture state, rainfall/condensation/evaporation transitions, and update order. Record the exact source revision and replace circular expectations with independently generated numeric vectors that are coefficient-, update-order-, rain-, solar-, and final-hour-sensitive.
2. Harden source boundaries before any array reads or conditioning: validate CDF-1 dimensions/types/offsets/alignment/WGS84 coordinate metadata/finite regular axes/strict daily UTC cadence and strict 0–40 values; enforce authoritative lower-48 gridMET/NBM coverage including the source-cell collar; validate NBM request times, ordered one-to-one snapped members, units, timeline, and physical ranges.
3. Make temporal and spatial behavior explicit and test all exact/fractional/edge cases, including the latest gridMET hold threshold, stale source metadata, missing brackets, every source-center edge, north/south orientation, and invalid corners.
4. Expand the replay manifest into a structurally runtime-validated identity for target geometry, source lattices/collar/orientation, request identities, source times, interpolation, conditioning, algorithm version, and schema. Exercise the real IndexedDB adapter for atomic save/abort, reload, hash/schema/identity failures, offline reconstruction byte equality, zero fetches, and reference-count deletion.
5. Drive the complete live provider end to end through successful fetch/decode/condition/sample/persist/install and all fail-closed paths. Prove no failed generation mutates or falls back, both freshness thresholds are exact, burnable coverage is mandatory, and all three distinct arrays reach the typed Rothermel contract.
6. Preserve and render both source valid times/ages, coverage, source-specific provenance, composite live/replay/stale/error state, and snapshot identity. Behaviorally test replay/delete actions and full-versus-incremental raster invalidation, every class scale/mask, and burning/burned precedence.
7. Remove stale production synthetic wording and assert that production store wiring uses only the live provider while synthetic fixtures remain test/calibration-only.

## Expected files
- `src/engine/data/{gridmet,nelson,openMeteoMoisture,moistureStorage,liveDeadFuelMoisture,synthetic}.ts`
- `src/state/store.ts`
- `src/ui/{moistureLayer,fireLayer,MapView,Legend,StatusBar}.tsx?`
- `src/ui/panels/SimulationPanel.tsx`
- focused T4 tests under `src/engine/__tests__`, `src/state/__tests__`, and `src/ui/__tests__`
- package metadata only for a real IndexedDB test environment if the repository lacks one
- `.omp/line/runs/T4/{reference-vectors.json,decision.md,handoff.md,plan.md}`

## Focused verification
Run only the T4 engine/data/store/UI test files changed or added, then `npm run build`. Tests will observe numeric Nelson vectors, mutated decoder/manifest invariants, live-provider success and every failure family, real IndexedDB reload/transactions/offline replay, typed Rothermel delivery, UI actions/status disclosures, and raster upload/invalidation behavior. No formatter, linter, or project-wide test suite.
