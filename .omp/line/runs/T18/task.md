# T18 — Add behavioral coverage for the custom WebGL fire layer

status: queued · rework: 0 · created: 2026-07-18T17:29:21.179Z

## Spec

## Pitch

The fire layer carries load-bearing projection, scheduling, and lifecycle logic. A fake-GL suite exists (fireLayer.test.ts) but covers only upload/paint mechanics; projection math, hidden-tab flush, resource cleanup, reset/invalidation, and any real-browser verification are untested — regressions can misplace or stale the fire raster while everything stays green. Close the I17-invariant coverage gap, plus one real-browser smoke.

## Goal

Behavioral coverage for the fire layer's I17-INVARIANT surface, asserting observables so the suite is order-independent with I17's renderer rewrite: (1) pure projection/geo mapping (bbox → mercator quad, row/col → texture coords, north/south orientation) extracted where needed and unit-tested; (2) lifecycle — reset/full invalidation, grid replacement, burning→burned transitions — asserted as pixels/effects for a given engine state; (3) hidden-tab scheduling (defer while hidden, exactly one flush on visible); (4) WebGL resource cleanup and re-add; (5) ONE Playwright smoke (new devDep, separate `npm run test:e2e`, excluded from `npm test`): ignite → run → captureViewArea → rendered layer follows the new bbox. Upload/texel/ramp mechanics remain I17's own acceptance criteria — explicitly not duplicated here.

## Decided

- Division of labor vs I17: this card owns the invariant surface; I17 owns upload accounting, texel encode/decode, and color-ramp parity for its new design. The existing fake-GL mechanics tests stay as-is until I17 replaces mechanism and tests together. Landing order does not matter; nothing here asserts upload-call shapes, texture formats, or prevBurning internals.
- Browser smoke: Playwright as devDependency; one spec under e2e/; `npm run test:e2e` script; NOT part of `npm test` (unit CI stays hermetic). Real GPU/compositor path is the point — a misprojected quad or stale texture only shows there.
- Pure extraction allowed but behavior-preserving only: the inline mercator/lat math in setGrid (fireLayer.ts:293-301) may move to a pure helper for testability; assertions target the function's outputs, not source locations (I17 may relocate call sites).
- Convention: extend the established fake-GL harness pattern (vi.stubGlobal document/RAF, mocked GL fns, layer.stats counters) — no parallel harness.

## Acceptance criteria

- Projection unit tests: for a known bbox, quad corners equal maplibre MercatorCoordinate values (NW/NE/SW/SE strip order per fireLayer.ts:296-297); latNorth/latSouth in radians; a NORTH/SOUTH INVERSION (swapped south/north mapping) fails the test — the misplaced-raster regression P16 names; row→texture-V orientation asserted (row 0 = north).
- Reset/invalidation: full invalidation repaints every cell (observable pixel state for a crafted engine), setGrid re-anchors geometry AND fully repaints; a subsequent tick paints incrementally (behavioral, not call-shape: assert resulting pixels).
- Burning→burned: a cell that burns out between paints renders the burned color afterward; a still-burning cell renders a burning-family color — asserted via pixel values for a fixed engine state (design-agnostic; exact ramp values remain I17's parity concern).
- Hidden-tab: with document.hidden=true, tickUpdate schedules no upload work; on visibilitychange to visible, exactly one flush runs and the raster reflects all missed updates (fake document/RAF, counter + pixel assertions).
- Cleanup: onRemove deletes texture, position buffer, and every cached program, and detaches the visibilitychange listener (spy assertions); onAdd after onRemove reinitializes and renders without stale handles (no throw, fresh texture created).
- Playwright smoke: launches the app, waits for engine ready, ignites via map click, runs ~N ticks, captures a new view area, and asserts the fire raster's rendered position tracks the new bbox (screenshot region or canvas readback against the known cell location); tagged e2e, runs via `npm run test:e2e`, excluded from `npm test`.
- Order-independence: the whole new suite passes on today's layer AND is written to pass unchanged after I17's texel/shader redesign (no assertions on texSubImage2D shapes, pixel-buffer identity, or writeRasterCell specifics beyond burning-vs-burned family distinction).
- No behavior change to the layer itself beyond pure-function extraction; existing tests remain green.

## Constraints (grounded in code)

- Existing harness: fireLayer.test.ts stubs document/RAF, mocks GL calls, and reads layer.stats — extend it; do not introduce a second fake-GL convention.
- Inline projection math: fireLayer.ts:293-301 (mercator quad, TRIANGLE_STRIP order NW/NE/SW/SE, latNorth/latSouth DEG2RAD); render() consumes maplibre CustomRenderMethodInput projection data (245-262) — synthetic-projection render tests are OUT (superseded by the real-browser smoke).
- Visibility handler: fireLayer.ts:229 (addEventListener) / 233 (remove); flush scheduling via scheduleFlush/triggerRepaint (393-395).
- onRemove cleanup inventory: texture, posBuffer, programs map (232-243).
- I17 (ready, may land first): data texels + shader age + changed-cell uploads; its ACs own the mechanics tests. This card MUST NOT assert those internals.
- Playwright: new devDependency + e2e/ directory + script; keep versions pinned; the spec must be deterministic (fixed seed via the app's existing seed path — synthetic/offline profile so no live providers in CI).
- MapView wiring (MapView.tsx:60-123) and store.captureViewArea drive the smoke's view-capture step.

## Blast radius (predicted)

- src/ui/__tests__/fireLayer.test.ts (extend) and/or sibling fireLayerLifecycle.test.ts
- src/ui/fireLayer.ts — pure-function extraction of projection math only (behavior-preserving)
- NEW e2e/fire-layer.spec.ts + playwright config; package.json (devDep + test:e2e script)
- Non-goals: upload/texel/ramp mechanics (I17), other layers' tests, panel tests, engine tests, `npm test` composition changes

## Evidence

- src/ui/__tests__/fireLayer.test.ts — existing fake-GL coverage: band geometry, buffer identity, RAF reuse, counters, overlay switching, color precedence
- src/ui/fireLayer.ts:191,229,232-243,245-262,290-335,393-395 — visibility handler, cleanup, render projection consumption, diff/paint, flush
- src/ui/fireLayer.ts:293-301 — inline mercator quad/lat math (untested today)
- src/ui/MapView.tsx:60-123 — layer wiring; store captureViewArea
- package.json — vitest only; no browser test infra today
- Board: I17 (ready) — GPU-age renderer rewrite owns upload/texel/ramp coverage

_Promoted from improvement P16 (test-gap, effort M)._

_Promoted from idea I18._

## Blast radius (predicted)

- src/ui/__tests__/fireLayer.test.ts
- src/ui/__tests__/
- src/ui/fireLayer.ts
- e2e/
- package.json
