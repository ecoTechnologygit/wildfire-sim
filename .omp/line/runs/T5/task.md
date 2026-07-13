# T5 — Replace factorized spread with verified Rothermel engine

status: building · rework: 0 · created: 2026-07-13T02:27:31.967Z

## Spec

## Goal
Replace the current reference-ROS multiplied by independent environmental factors with a verified surface-fire Rothermel implementation and establish the typed dead-fuel-moisture contract required by T4.

## Acceptance criteria
- Production spread rate is computed by one documented Rothermel surface-fire path from the existing fuel model, terrain, wind, and per-cell dead-fuel moisture inputs; the old `BASE_ROS_M_PER_MIN × registry.combined` path is removed, not retained as a fallback.
- `Grid`/provider/engine contracts expose separate 1-hour, 10-hour, and 100-hour dead-fuel moisture arrays in percent dry mass. The three classes are delivered to the Rothermel calculation with explicit types/names; no generic moisture scalar remains in the production spread path and 1000-hour moisture is not introduced.
- Existing fuel-model data is mapped explicitly to Rothermel fuel-bed parameters and dead time-lag classes. Unsupported or invalid fuel parameters and non-finite/out-of-contract moisture values fail preparation/readiness rather than silently substituting values.
- Wind and slope are combined through the standard Rothermel equations and directional projection used by the simulation. Existing ambient-relative-humidity moisture heuristics and the generic `1 - grid.moisture` multiplier are deleted from production code.
- Unit conversions are explicit and centralized. The public engine boundary keeps SI quantities and percent-dry-mass moisture; internal conversions required by the selected Rothermel reference are performed once during preparation or in allocation-free numeric code.
- Per-spread-attempt execution remains allocation-free: no object/array creation, lookup-table construction, provenance work, or conversions that can be precomputed are added to the hot path.
- Numerical tests compare no-wind/no-slope, wind-only, slope-only, combined wind/slope, high-moisture/extinction, and at least two representative fuel models against published BehavePlus/Albini or independently generated reference vectors with cited source/version and explicit tolerances.
- Boundary tests cover zero wind/slope, directional symmetry/projection, moisture at and around extinction, nonburnable fuel, and rejection of NaN/infinite/negative or class-invalid moisture.
- Integration tests prove changing each of the 1-hour, 10-hour, and 100-hour arrays can affect the Rothermel result according to the fuel model weighting and prove the removed generic factor/ambient-RH path cannot affect production ROS.
- Existing simulation behavior unrelated to the spread-rate model remains compatible: ignition/fire-state transitions and incremental tick/render contracts continue to pass focused tests.

## Constraints
- This task implements and numerically validates Rothermel only. Live gridMET/Open-Meteo acquisition, Nelson conditioning, replay persistence, and moisture-map UI belong to blocked task T4 and must not be started here.
- Use the existing project conventions and fuel-model source data; do not add a second spread model, compatibility shim, deprecated generic moisture field, or temporary live-data bridge.
- Controlled synthetic providers may use deterministic typed moisture fixtures for tests until T4 replaces the all-zero production moisture source.
- Prefer a boring, source-traceable implementation over an abstraction framework. Document the exact equations/reference in code-facing comments/tests.

## Pointers
- `src/engine/grid.ts`
- `src/engine/types.ts`
- `src/engine/engine.ts`
- `src/engine/factors/moisture.ts` and the factor registry
- `src/engine/data/providers.ts`
- `src/engine/data/synthetic.ts`
- `src/engine/__tests__/`
- T4 is blocked on this task and must remain blocked until this task lands.

## Blast radius (predicted)

- src/engine/grid.ts
- src/engine/types.ts
- src/engine/engine.ts
- src/engine/factors/
- src/engine/data/providers.ts
- src/engine/data/synthetic.ts
- src/engine/__tests__/
