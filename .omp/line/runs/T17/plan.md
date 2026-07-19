# T17 plan (as executed — continuation session)

First pass (commit 9c7181e), all DONE:
1. Ring versioning on CrownEventRing/EmberEventRing + store.ts snapshot() wiring.
2. Instance-held InfluenceContext reuse in engine.ts step().
3. Inline/reused ember RNG (MulberrySequence).
4. ignitedCells/retiredCells engine live views.

This continuation session, all DONE:
5. fireLayer.ts renderer redesign: 'base'-mode texture stores per-cell DATA
   texels (RG32I: ignitionTick + packed state/attribution/crown); fragment
   shader computes burning/burned color in-shader from (uTick − ignitionTick)
   using ramp constants generated from the same EMBER_RAMP/AGE_BUCKETS the
   CPU compositor uses. Non-'base' display modes (fuel/elevation/moisture/
   outputs) keep the pre-existing CPU-composited RGBA path unchanged — see
   decision.md for why this split is correct, not a scope-dodge.
6. `prevBurning` scan-and-copy deleted; `tickUpdate` uses
   `engine.ignitedCells`/`engine.retiredCells` directly. Discovered and fixed
   a real correctness gap this surfaced: `engine.ignite()` (manual/UI
   ignition) didn't populate `ignitedCells`, and a still-burning cell's
   `crownClassification` can be re-evaluated (and change) on every tick it's
   in the frontier — both are now tracked (`ignite()` pushes to
   `proposalTargets`; a new `engine.crownChangedCells` view) so 'base' mode
   never renders stale data while staying O(changes).
7. Texel encode/decode pure functions (`encodeFireTexel`/`decodeFireTexel`),
   unit-tested for round-trip incl. -1/large ticks (fireTexel.test.ts).
8. Uploaded-texel counter (`stats.texelsUploaded`) added to dirty-band
   accounting; test proves it scales with changes, not frontier
   (fireLayerUpload.test.ts).
9. `fireLayerLifecycle.test.ts` (T18) adapted: every payload-reading
   assertion now decodes the RG32I texel and cross-checks against live
   engine/grid state, never a hardcoded RGBA literal — same test names,
   scenarios, and invariants (row-0-north, full-repaint-on-invalidate,
   burning-vs-burned family, hidden-tab coalescing, exactly-one-flush,
   cleanup). fireLayer.test.ts/elevationLayer.test.ts/moistureLayer.test.ts
   (pre-existing, non-'base'-mode) verified unchanged/untouched.
10. New targeted tests for the first pass's mechanisms:
    ring-version-gating (ringVersioning.test.ts), ctx-field-overwrite
    (ctxAndChangedCells.test.ts), ignitedCells/retiredCells exactness
    (ctxAndChangedCells.test.ts).
11. Committed benchmark (scripts/benchmark.ts, `npm run benchmark`) +
    before/after numbers recorded in decision.md.
12. e2e/fire-layer.spec.ts (real Playwright/Chromium) run against the
    redesigned renderer: PASSED — confirms actual GPU shader execution
    renders ignition/spread/re-grid correctly, independent of internal
    texture format.

Full suite: 507/507 vitest tests green, `npx tsc --noEmit` clean, `npm run
build` clean, e2e smoke green.
