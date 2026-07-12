# T1 implementation and rework plan

## Rework #2 approach
1. Remove the remaining scalar `SimulationEngine.setEnv` compatibility mutator and its engine import; all callers install an `EnvironmentField` explicitly.
2. Replace intermediate-factor-only regional assertions with a deterministic simultaneous-fire outcome oracle using the production wind and moisture factors that fails when weather is sampled globally or replaced by representative weather.
3. Replace identical-engine MANUAL equivalence with one fixed-seed, fixed-action expected statistics and state-hash oracle for a `ConstantEnvironmentField`.
4. Render `weatherSampleLabel` immediately beside StatusBar convergence risk and cover both `ACTIVE-FRONT MAX` and `GRID CENTER` through observable server-rendered output.

## Files touched
- `src/engine/engine.ts`
- `src/engine/__tests__/environmentField.test.ts`
- `src/ui/StatusBar.tsx`
- `src/ui/__tests__/StatusBar.test.ts`
- `.omp/line/runs/T1/{plan,decision,handoff}.md`

## Exact evidence
- `./node_modules/.bin/vitest run src/engine/__tests__/environmentField.test.ts src/ui/__tests__/StatusBar.test.ts` — 2 files and 5 tests passed.
- `./node_modules/.bin/vitest run src/engine/__tests__/openMeteo.test.ts src/engine/__tests__/environmentField.test.ts src/engine/__tests__/storeWeather.test.ts src/engine/__tests__/engine.test.ts src/ui/__tests__/StatusBar.test.ts` — all 5 T1-focused files and 39 tests passed.
- `./node_modules/.bin/tsc --noEmit` — passed with no diagnostics.
