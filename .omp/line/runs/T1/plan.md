# T1 exceptional rework #3 plan

## Approach
1. Replace tolerance-only coordinate lookup with a defensive one-to-one assignment: every returned coordinate must match exactly one requested lattice slot, and every requested slot must be assigned exactly once. Reject zero-match, multi-match, duplicate, and reordered/adjacent substitution payloads.
2. Parse `current.time` as a strict Open-Meteo timestamp and require it to agree with the response's hourly timeline semantics, while preserving the existing all-or-nothing fetch behavior.
3. Strengthen the active-front representative regression so the maximum-risk burning source is visited before a lower-risk final source; assert both representative weather and provenance without adding a second field scan.

## Files to touch
- `src/engine/data/openMeteo.ts`
- `src/engine/__tests__/openMeteo.test.ts`
- `src/engine/__tests__/environmentField.test.ts`
- `.omp/line/runs/T1/{plan,decision,handoff}.md`

## Exact evidence
- `./node_modules/.bin/vitest run src/engine/__tests__/openMeteo.test.ts src/engine/__tests__/environmentField.test.ts` — 2 files and 15 tests passed.
- `./node_modules/.bin/vitest run src/engine/__tests__/openMeteo.test.ts src/engine/__tests__/environmentField.test.ts src/engine/__tests__/storeWeather.test.ts src/engine/__tests__/engine.test.ts src/ui/__tests__/StatusBar.test.ts` — all 5 prior T1-focused files and 41 tests passed.
- `./node_modules/.bin/tsc --noEmit` — passed with no diagnostics.
