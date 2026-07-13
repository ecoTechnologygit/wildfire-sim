# T5 implementation plan

## Approach
1. Replace the spread-factor multiplication path with one source-traceable Rothermel 1972 surface-fire calculation. Represent Scott & Burgan fuel models with explicit load, SAV, depth, heat, and extinction parameters, and precompute fuel-bed constants outside the spread-attempt hot path.
2. Change the grid and provider contract to three typed dead-fuel moisture arrays (`deadFuelMoisture1hPct`, `deadFuelMoisture10hPct`, `deadFuelMoisture100hPct`) in percent dry mass. Validate fuel codes and all three moisture classes during engine preparation.
3. Keep extensible non-Rothermel factors only where they do not duplicate fuel/moisture/slope/wind physics; remove obsolete production factor implementations and migrate callers/configuration.
4. Add deterministic synthetic moisture fixtures and focused numerical, boundary, validation, hot-path, and engine integration tests. Cite the exact reference implementation/vector provenance and use explicit tolerances.

## Expected files
- `src/engine/{grid,types,engine,factors}.ts`
- `src/engine/factors/` and registration/call sites
- `src/engine/data/{providers,synthetic}.ts`
- focused files under `src/engine/__tests__/`
- run artifacts under `.omp/line/runs/T5/`

## Focused test plan
- Direct Rothermel reference vectors: no wind/slope, wind only, slope only, combined projection, extinction, and representative short/long-dead-fuel models.
- Boundary/contract tests: zero wind/slope, projection symmetry, extinction edge, nonburnable fuel, invalid fuel and NaN/infinite/negative/class-invalid moisture rejection.
- Integration tests: each moisture time-lag array independently changes ROS where its fuel load is nonzero; ambient RH and removed generic factors cannot affect ROS; ignition/tick/render-related engine contracts remain intact.
- Run only the focused engine/type/provider Vitest files touched by this task.

## Rework #1
- Add a one-tick `SimulationEngine.step` contract using TL3, whose 1h, 10h, and 100h dead-fuel loadings are all nonzero. Keep ignited source cells at the benchmark moisture while changing exactly one receiving-cell moisture array per case, so dropped arrays, class misordering, and source-versus-target indexing alter the observable ignition outcome.
- Expand preparation rejection cases across every named time-lag array and both non-finite and out-of-contract values, asserting the full class-specific diagnostic.
- Run only `src/engine/__tests__/engine.test.ts`; production changes are permitted only if this coverage exposes a defect.
