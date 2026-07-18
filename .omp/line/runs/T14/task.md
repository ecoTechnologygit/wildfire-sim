# T14 — Expose intensity, flame length, and arrival-time output layers

status: rework · rework: 0 · created: 2026-07-18T17:29:09.692Z

## Spec

## Pitch

The grid records ignition tick but the renderer uses it only for flame-age coloring; Byram fireline intensity and head-fire ROS are computed per burning cell every tick (crown/ember diagnostics) and thrown away. Persisting two values and deriving three layers exposes operationally meaningful physics — arrival time, intensity, flame length, ROS, burn duration — as selectable map layers with honest units, formula provenance, inspection, and deterministic export.

## Goal

A 'FIRE OUTPUTS' DisplayMode with a quantity sub-selector (arrival time | fireline intensity | flame length | head ROS | burn duration), following the moisture/MoistureClass two-level precedent. Two new eagerly-allocated Float32Arrays on SimGrid persist head-fire ROS (m/min) and Byram intensity (MW/m) once per cell at its first burning tick; arrival, flame length (Byram 1959, cited), and burn duration derive at render. Legend shows the active quantity's ramp, units, and formula citation; a hover readout gives exact per-cell values while in the mode; export emits a deterministic GeoJSON FeatureCollection of burned-cell center points carrying all five quantities. Zero hot-path cost beyond two write-once stores; live behavior unchanged outside the mode.

## Decided

- Recording semantics: persist head-fire (wind-aligned) Rothermel ROS and Byram intensity ONCE per cell at its FIRST tick as a burning source — the exact Phase-2 values crown/ember diagnostics already trust (engine.ts:474-491). "Effective ROS" is DEFINED as this quantity, not the per-pair directional ROS (engine.ts:439-448). Cells never evaluated as a source (e.g. ignited on the final tick) are explicit NaN no-data, distinguishable from 0. Timing documented: ignitionTick = t, values reflect first-source-tick (t+1) weather.
- Memory policy: eager allocation, write-once guard; the draft's "optional arrays" clause is DROPPED. 2 × Float32Array = 8 B/cell, consistent with grid.ts:85-101. Hot-path guarantee: zero additional per-tick allocations, ≤2 stores per cell lifetime.
- Derived quantities (no arrays): arrival minutes = ignitionTick × minutesPerTick; flame length m = 0.0775 × (intensity kW/m)^0.46 (Byram 1959, cited at the definition); burn duration = burnTicksFor(fuel) × minutesPerTick (per-fuel residence constant), rendered only where ignitionTick ≠ -1.
- Layer UI: ONE new DisplayMode 'outputs' + sub-selector for the five quantities (moisture/MoistureClass pattern, Legend.tsx:12-57). Legend: ramp + units (min | kW/m | m | m/min | min) + formula/provenance line per quantity.
- Cursor inspection: hover readout active only in FIRE OUTPUTS mode; shows all five exact values for the hovered cell from persisted/derived arrays; no engine involvement.
- Export: GeoJSON FeatureCollection of burned-cell CENTER POINTS (cells with ignitionTick ≠ -1), properties = all five quantities (NaN → property omitted), canonical/deterministic serialization. GeoTIFF and Esri ASCII grid REJECTED (dependency weight; single-cellsize geolocation lie on a geographic grid).
- Validation: flame-length relation pinned against ≥2 published Byram/Andrews anchor values with citations and stated tolerance; monotonicity tests (intensity↑ ⇒ flame length↑; ROS↑ ⇒ intensity↑ at fixed fuel/moisture).
- Harness clause CUT: T7 (historical replay scoring) is blocked/unbuilt. This card guarantees only that the arrival export is a documented, stable contract T7 can later consume. No scoring changes.

## Acceptance criteria

- Persistence: intensity and head ROS written once per cell at first source evaluation; a second evaluation never overwrites; resetFires() restores NaN; never-burned and never-evaluated cells are NaN.
- Final-tick edge: a cell ignited on the last simulated tick has arrival time but NaN intensity/ROS/flame length — rendered and exported as no-data, tested.
- Flame length: derives from persisted intensity via the cited Byram relation; ≥2 published anchor values pinned within stated tolerance; NaN intensity ⇒ NaN flame length.
- Monotonicity: at fixed fuel/moisture, increasing persisted intensity strictly increases flame length; increasing ROS strictly increases intensity (Byram I = H·w·R seam).
- Burn duration: equals burnTicksFor(fuel[i]) × minutesPerTick for burned cells; not rendered for never-burned cells.
- Layer UI: 'FIRE OUTPUTS' mode + sub-selector switches all five quantities; Legend shows correct units and formula citation per quantity; no-data visually distinct from any ramp value.
- Hover readout: exact values (arrival min, kW/m, m, m/min, duration min) for the hovered cell while in the mode; NaN shown as explicit no-data.
- Export: GeoJSON of burned-cell center points with all five properties; byte-identical across repeat exports of the same run (deterministic serialization); imports cleanly into GIS (valid GeoJSON, WGS84 lon/lat).
- Hot path: zero additional per-tick allocations; existing engine tests (spotting/crown byte-identity) pass unchanged.
- Live view regression: existing display modes, fire rendering, manifests, and bundles unchanged outside the new mode.

## Constraints (grounded in code)

- Persistence hook: Phase 2 visits every frozen-frontier source per tick (engine.ts:464-511); write-once guard can mirror the crownEvaluationTick == -1 pattern (engine.ts:498-501). Both RNG-neutral: persistence must not touch any RNG path (spotting byte-identity tests enforce this).
- Reset path: resetFires() clears per-cell state (engine.ts:614-621) — new arrays must NaN-fill there.
- Physics seams: rothermelSpreadRateMPerMin + byramFirelineIntensityMWPerM (rothermel.ts:344-394); unit boundary MW/m → kW/m via crown.ts byramIntensityKWPerM — flame-length formula takes kW/m, conversion must reuse the existing explicit boundary.
- Burn duration source: burnTicksByCode from catalog residenceMin (engine.ts:175-186, types.ts:73-76) — duration calibration only; presented as such in provenance help.
- Rendering precedent: custom WebGL raster layers (fireLayer.ts:245-304, moistureLayer/elevationLayer patterns); Legend two-level precedent (moisture + MoistureClass sub-selector).
- DisplayMode wiring: store.ts:34 (union), 713 (setDisplayMode gating for engine-dependent modes — 'outputs' needs the same published-generation gate).
- Grid CRS: WGS84 bbox with ~square metric cells — cell-center lon/lat derivable from bbox + rows/cols (grid geometry precedent in fireLayer.ts:293-301).
- T7 is BLOCKED; no dependency on or change to any scoring/harness code.

## Blast radius (predicted)

- src/engine/grid.ts — 2 new Float32Arrays (NaN-filled, eager)
- src/engine/engine.ts — write-once persistence in Phase 2; NaN reset in resetFires
- src/engine/rothermel.ts (or crown.ts adjacent) — flameLengthM(intensityKWPerM) with Byram citation
- src/state/store.ts — DisplayMode 'outputs' + sub-selector state + export action
- NEW src/ui/fireOutputsLayer.ts — raster layer for the five quantities (moistureLayer pattern)
- src/ui/Legend.tsx — mode radio, sub-selector, units, formula/provenance lines
- src/ui/MapView.tsx — layer registration + hover readout
- Tests: src/engine/__tests__/ (write-once/reset/no-data semantics, final-tick edge, published-value pins, monotonicity, export determinism), src/ui/__tests__/ (mode switching, legend content, hover readout)
- Explicit non-goals: no scoring/harness changes (T7); no GeoTIFF/ASCII-grid; no manifest/bundle schema changes; no per-pair ROS recording; no lazy-array convention

## Evidence

- src/engine/grid.ts:51-54,71-72,85-101 — per-cell arrays; ignitionTick; eager allocation
- src/engine/engine.ts:127-134,174-186,439-448,464-511,614-621 — transient source physics; residence calibration; per-pair vs per-source ROS; Phase-2 hook; reset path
- src/engine/rothermel.ts:344-394 — Byram intensity seam + unit conversion constants
- src/engine/crown.ts:52-55 — explicit MW/m → kW/m unit boundary
- src/engine/types.ts:73-76,257-266 — residenceMin; tuning docs
- src/ui/fireLayer.ts:245-304 — WebGL raster layer pattern + grid geometry
- src/ui/Legend.tsx:12-57; src/state/store.ts:34,713 — DisplayMode/sub-selector precedent
- .omp/line: T7 blocked (historical replay scoring — the "harness" P5 referenced)

_Promoted from improvement P5 (vision, effort M)._

_Promoted from idea I14._

## Human answer (2026-07-18T22:51:23.457Z)

Proceed via the sanctioned recovery path: reclaim T14 (worktree/commits preserved, no rework needed) and re-run gate + fresh review + land through the normal flow to clear the stuck landing/review state, same as T13's resolution.

## Human answer (2026-07-18T22:55:07.740Z)

Same recovery as before: reclaim, force gate, fresh review at the new head, land immediately after. Worktree/commits preserved, no rework needed — this is a known recurring rebase-invalidation pattern in the land tool, not a code issue.

## Blast radius (predicted)

- src/engine/grid.ts
- src/engine/engine.ts
- src/engine/rothermel.ts
- src/state/store.ts
- src/ui/Legend.tsx
- src/ui/MapView.tsx
- src/ui/fireOutputsLayer.ts
- src/engine/__tests__/
- src/ui/__tests__/
