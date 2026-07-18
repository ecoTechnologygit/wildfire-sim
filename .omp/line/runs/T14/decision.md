# T14 — FIRE OUTPUTS display mode: decisions

## Write-once persistence guard
Used the NaN value itself as the "not yet evaluated" sentinel (both new
arrays are `Float32Array(...).fill(NaN)`) rather than a separate boolean/tick
flag. `resetFires()` NaN-fills them back. Guard: `if
(Number.isNaN(grid.headFireRosMPerMin[from])) { ...write both... }`. This is
simpler than mirroring `crownEvaluationTick`'s int32 `-1` sentinel literally
(crownEvaluationTick is NOT itself write-once — it's overwritten every source
evaluation, since it's a diagnostic recency marker) — the card's reference to
that pattern is about the *sentinel-then-check* idiom, not a claim that
`crownEvaluationTick` itself is write-once. NaN is a cleaner sentinel here
because the persisted quantity is itself a float and "no data" must be
distinguishable from any real (including zero) value — NaN does that for
free and composes correctly through every downstream arithmetic derivation
(NaN propagates to arrival/flameLength without extra branching).

## FIRE OUTPUTS bypasses fire-state rendering precedence
`writeRasterCell`'s existing precedence (Burning always ember-colors, Burned
always the fixed dark tint, *regardless of mode*) would make an 'outputs'
mode indistinguishable from 'base' — the whole point is to color already-
burned/burning cells by quantity. Rather than thread a new condition through
every existing branch, added a single early-return `if (mode === 'outputs')
{ writeFireOutputsColor(...); return; }` at the top, before the Burning/Burned
checks. Every other mode's code path is completely untouched (byte-identical
control flow), which is what the "live behavior unchanged outside the mode"
acceptance criterion demands and what the existing fireLayer.test.ts/
fireLayerLifecycle.test.ts suites (unmodified, still green) verify.

## Ramp domains are fixed, documented approximations — not dynamic scans
Elevation's "local scale" is computed once from a full grid scan because
elevation is static per generation. Fire-outputs quantities are NOT static —
they grow as the fire progresses — so a one-time scan at generation-ready
would be wrong (everything NaN at tick 0) and a per-paint full-grid scan
would violate the "allocation/cost-free UI painting" pattern established by
the incremental fireLayer architecture. Instead:
- Arrival's ceiling is `engine.tick * minutesPerTick` (elapsed sim time) —
  free, already read every paint call, and always correct (nothing can have
  arrived later than "now").
- Intensity/ROS/duration/flameLength use fixed literature-grounded ceilings
  (NWCG PMS 410-1's highest tabulated class for intensity/flameLength;
  `ROS_CLASS_M_PER_MIN.EX` — already an in-repo citable constant — for ROS;
  a generous 60-minute cap for duration) with clip-to-top-color beyond the
  ceiling, exactly like `MOISTURE_SCALES`'s fixed 85/60/40% domains already
  do. These are **visualization-only**; hover and export always return exact,
  un-clipped values regardless of ramp domain choices.

## Legend's `simMinutes` selector is mode-gated to avoid a tick-rate re-render regression
Naively selecting `state.stats.simMinutes` for the arrival ramp ceiling would
make `<Legend>` re-render on every simulation tick (stats is a fresh object
every tick) even outside FIRE OUTPUTS mode — a real, avoidable regression to
"live behavior unchanged outside the mode." Selector returns `0` (a stable
value) whenever `displayMode !== 'outputs'`, so zustand's `Object.is` check
sees no change and skips the re-render outside the new mode.

## Color ramp reuses `elevationLayer.ts`'s Viridis LUT
No new color table. `elevationLutIndex`/`VIRIDIS_LUT`/`viridisCss` are
already exported, tested, and byte-quantized; fire-outputs values just map
through the same 0–255 LUT index with a per-quantity 0..domainMax range.

## GeoJSON export reuses `runManifest.ts`'s `canonicalJson`
Rather than write a bespoke deterministic serializer, reused the app's one
existing canonical-JSON function (sorted object keys, non-finite numbers
rejected) — the same one `canonicalDetectionSnapshot`/`exportEnsembleManifest`
already use. `canonicalFireOutputsGeoJSON` is a one-line wrapper matching
`canonicalDetectionSnapshot`'s exact shape (an established, non-tiny-function
exception: exported name is a stable domain concept, public API used by
store.ts and tests).

## Export action is store-only, not wired to a UI download button
`exportEnsembleManifest()`/`exportDetectionSnapshot()` are both, today,
store-level-only actions with no UI download button anywhere in the
codebase (verified — no callsite outside store.ts and their tests).
`exportFireOutputsGeoJSON()` follows the identical precedent: the task card
requires "export emits a deterministic GeoJSON FeatureCollection," which is
fully satisfied and tested at the store/pure-function layer. Adding a new UI
download affordance would be scope beyond both the card and the established
pattern for the two existing export actions.

## `fireOutputValuesAt` builds an explicit typed literal, not a cast
Initially wrote `{} as Record<FireOutputQuantity, number>` (mirroring an
existing `store.ts` pattern at two call sites) but the project's
`ts-no-inline-cast-access` rule fired on it. Rewrote as an explicit 5-field
object literal — no cast, every field individually type-checked, and
arguably clearer than a loop for a fixed 5-quantity record.
