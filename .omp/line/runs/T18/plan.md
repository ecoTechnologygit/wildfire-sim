# T18 plan — fire layer test-gap closure + real-browser smoke

## Goal
Close the T17-invariant coverage gap in `fireLayer.ts` (projection/geo mapping,
lifecycle, hidden-tab scheduling, WebGL cleanup) with observable assertions
that survive T17's future renderer rewrite, plus one real-browser Playwright
smoke of the ignite/run/re-bbox path.

## Approach
1. Extract the inline mercator quad / lat-bounds math (fireLayer.ts:293-301)
   into a pure `projectFireQuad(bbox)` function. Behavior-preserving —
   `setGrid` calls it and assigns the same fields it always did.
2. New sibling unit-test file `fireLayerLifecycle.test.ts` (existing
   `fireLayer.test.ts` stays untouched — it owns upload/paint mechanics per
   the card's division of labor with T17). Extends the same fake-GL harness
   pattern (document/RAF stubs, mocked GL fns, layer.stats).
3. Real-browser smoke: rather than booting the production `App`/store (which
   is fail-closed on live USGS/LANDFIRE/gridMET data by design — T3/T4/T8 —
   with no synthetic bypass), build a minimal, additive, network-free
   harness page (`e2e/harness/`) that wires the SAME `FireRasterLayer` to a
   real `maplibregl.Map` and a `SimulationEngine` built from the repo's own
   existing synthetic providers (`engine/data/synthetic.ts`, fixed seed).
   Playwright drives it with real mouse clicks/drags and canvas readback.
4. `test:e2e` script + pinned `@playwright/test` devDependency; excluded
   from `npm test` (vitest's `include` only globs `src/**/__tests__`).

## Files to touch
- `src/ui/fireLayer.ts` — pure extraction only.
- `src/ui/__tests__/fireLayerLifecycle.test.ts` — new.
- `e2e/harness/index.html`, `e2e/harness/main.ts` — new.
- `e2e/fire-layer.spec.ts` — new.
- `playwright.config.ts` — new.
- `package.json` — devDep + script.
- `.gitignore` — Playwright output dirs.

## Test plan
- `npx vitest run src/ui/__tests__/fireLayer.test.ts src/ui/__tests__/fireLayerLifecycle.test.ts` — behavior preserved + new coverage green.
- Mutation check: swap north/south in `projectFireQuad`, confirm both the
  unit suite and the Playwright smoke fail; revert, confirm green again.
- `npx tsc --noEmit` — full project compiles.
- `npm test` — full suite green, e2e not included.
- `npx playwright test` — smoke green, repeated runs for flake-check.
