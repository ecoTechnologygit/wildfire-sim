# T6 implementation plan

## Rework approach

1. Reproduce every deterministic-gate failure in the focused engine and store suites and trace each assertion to the existing environment, readiness, timer, and weather lifecycle contracts.
2. Restore established burning-source environment sampling order while retaining T6's separate frozen-frontier ember traversal and source-addressed deterministic RNG.
3. Restore generation-scoped all-provider readiness: stale callbacks must not hold the current generation loading, and queued timers must be cancelled/invalidated when replacement fails.
4. Restore weather field ignition, tick progression, reset rewind, and grid-reroll invalidation behavior without weakening the mandatory fail-closed EVT provider semantics.
5. Add only regression coverage needed for a compatibility behavior not already protected, then run the affected focused Vitest suites and committed-state build.

## Files expected to change

- `src/engine/engine.ts` and focused environment/spotting tests only if an uncovered ordering boundary requires a regression
- `src/state/store.ts` and focused store readiness/weather tests only if an uncovered lifecycle boundary requires a regression
- `.omp/line/runs/T6/{plan,decision,handoff}.md`

## Focused verification

- `npx vitest run src/engine/__tests__/environmentField.test.ts src/engine/__tests__/spotting*.test.ts`
- `npx vitest run src/engine/__tests__/storeReadiness.test.ts src/engine/__tests__/storeWeather.test.ts`
- `npm run build` from committed state
