# T1 implementation and rework plan

## Approach
1. Keep one engine-owned `EnvironmentField`: MANUAL is `ConstantEnvironmentField`, LIVE is `OpenMeteoEnvironmentField`; remove the scalar constructor input and migrate every caller.
2. Validate Open-Meteo as a complete ordered lattice batch: every slot must match its requested coordinate within 0.001°, units must match for current and hourly groups, and all locations must share 168 parseable timestamps at an exact one-hour cadence.
3. Preserve deterministic action precedence by invalidating pending weather requests on manual edits, and preserve truthful representative provenance with an engine-owned grid-center/active-front marker updated only when the matching sample is copied.
4. Make wind and moisture factor modes follow the active environment mode while retaining their LIVE-capable Open-Meteo source names.
5. Prepare the meteorological toward-vector once after each source sample, reuse it for every neighbor influence, and continue using scalar risk scoring plus caller-owned environment storage.
6. Strengthen observable regressions for parser timelines/coordinates/units, deferred fetches, non-tick labels, factor modes, production wind plus RH divergence, source work counts, constant-field determinism, and spatial circular interpolation.

## Files touched
- `src/engine/data/openMeteo.ts`
- `src/engine/engine.ts`, `src/engine/factors.ts`, `src/engine/factors/wind.ts`
- `src/state/store.ts`
- `src/engine/__tests__/openMeteo.test.ts`, `environmentField.test.ts`, `storeWeather.test.ts`, `engine.test.ts`
- `.omp/line/runs/T1/{plan,decision,handoff}.md`

## Focused evidence
- `./node_modules/.bin/vitest run src/engine/__tests__/openMeteo.test.ts src/engine/__tests__/environmentField.test.ts src/engine/__tests__/storeWeather.test.ts src/engine/__tests__/engine.test.ts` — 4 files and 37 tests passed.
- `./node_modules/.bin/tsc --noEmit` — passed with no diagnostics.
