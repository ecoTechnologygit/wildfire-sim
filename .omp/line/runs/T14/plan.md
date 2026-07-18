# T14 — FIRE OUTPUTS display mode: plan

## Approach
Follow the moisture/MoistureClass two-level DisplayMode precedent exactly
(Legend.tsx MODES + sub-selector, fireLayer.ts writeRasterCell branch,
store.ts DisplayMode union + gating). Persist two Float32Arrays on SimGrid
(head-fire ROS, Byram intensity) with a write-once NaN-sentinel guard in
engine.ts Phase 2 — the same tick/values crown/ember diagnostics already
compute and trust, so zero new physics and zero new per-tick allocations.
Derive arrival/flameLength/duration purely at render/export time in a new
`src/ui/fireOutputsLayer.ts` module (moistureLayer.ts pattern) that the
raster layer, Legend, hover readout, and GeoJSON export all share.

## Files to touch
- `src/engine/grid.ts` — two new eager NaN-filled Float32Arrays.
- `src/engine/engine.ts` — write-once persistence in Phase 2 (NaN sentinel
  guard, mirrors the crownEvaluationTick == -1 pattern); NaN-reset in
  `resetFires()`.
- `src/engine/rothermel.ts` — `flameLengthM(intensityKWPerM)` + Byram (1959)
  citation constant, adjacent to the existing Byram intensity seam.
- NEW `src/ui/fireOutputsLayer.ts` — quantity descriptors/units/formulas,
  `fireOutputValue`/`fireOutputValuesAt` (exact per-cell values, no engine
  mutation), `writeFireOutputsColor` (Viridis LUT reuse from
  elevationLayer.ts), `fireOutputLegendTicks`, `fireOutputsFeatureCollection`
  + `canonicalFireOutputsGeoJSON` (reuses `runManifest.ts`'s `canonicalJson`
  for deterministic serialization, same as `canonicalDetectionSnapshot`).
- `src/ui/fireLayer.ts` — `writeRasterCell` gains an early-return 'outputs'
  branch (bypasses the Burning/Burned fire-state precedence, since outputs
  must color already-burned cells too); `FireRasterLayer` threads a
  `fireOutputQuantityRef` getter through to `paintCell`.
- `src/state/store.ts` — `DisplayMode` gains `'outputs'`; new
  `fireOutputQuantity`/`hoveredFireOutputCell` state + `setFireOutputQuantity`/
  `setHoveredFireOutputsAtLngLat`/`clearHoveredFireOutputs`/
  `exportFireOutputsGeoJSON` actions; `setDisplayMode`'s published-generation
  gate extended to include `'outputs'` (same clause as elevation/moisture).
- `src/ui/Legend.tsx` — FIRE OUTPUTS mode radio + quantity sub-selector +
  ramp/units/citation + hover readout block.
- `src/ui/MapView.tsx` — `fireOutputQuantity` getter into `FireRasterLayer`;
  `mousemove`/`mouseout` hover wiring gated on `displayMode === 'outputs'`.
- `src/styles/global.css` — two small text rules for the formula/hover lines.
- Tests: `engine.test.ts` (write-once/reset/no-data/final-tick-edge/head-fire
  vs per-pair distinction), `rothermel.test.ts` (Byram flame-length anchor
  pins + monotonicity + NaN), NEW `fireOutputsLayer.test.ts` (values, color,
  legend ticks, GeoJSON shape/determinism/NaN-omission), `Legend.test.ts`
  (mode switching, sub-selector, citation, hover readout), NEW
  `storeFireOutputs.test.ts` (store wiring, hover, export, reset).

## Test plan
- Engine: NaN until first source tick, write-once never overwritten while
  burning, final-tick edge (ignited-but-unevaluated cell stays NaN),
  resetFires() NaN-fill, persisted value matches an independently
  recomputed head-fire ROS/intensity and diverges from an off-axis
  directional ROS (proves it's the head-fire quantity, not a per-pair one).
- Rothermel: flame length pinned against 2 published NWCG PMS 410-1 anchor
  pairs (10% tolerance — the table itself rounds to the nearest foot),
  strict monotonicity, NaN propagation, and the full Byram ROS→intensity→
  flame-length composition chain.
- UI/store: mode+sub-selector switching, legend units/citation per quantity,
  no-data (alpha 0) vs ramp color (alpha 225), hover exact values with
  explicit "NO DATA" for NaN, GeoJSON determinism/valid-JSON/NaN-omission/
  center-point-only-for-ignited-cells, export reflects resetFires().
