# T3 — Require and visualize complete real USGS 3DEP elevation

status: building · rework: 0 · created: 2026-07-12T17:24:39.583Z

## Spec

# Require and visualize complete real USGS 3DEP elevation

## Pitch — what & why
Every simulation cell must use actual USGS 3DEP elevation; synthetic, missing, or partially loaded terrain is unacceptable. Users also need to inspect that model input directly: a color-coded elevation mode makes local ridges, valleys, and relief visible and proves what the slope factor consumes without mixing elevation colors into fuel classification.

## Goal
Require 100%-covered, keyless USGS 3DEP Bare Earth DEM for every grid; block simulation until all configured providers settle; and add mutually exclusive `BASE MAP | FUELS | ELEVATION` display modes. ELEVATION renders validated per-cell meter elevations with a per-grid Viridis scale and meter legend. Fire always renders above the selected base-data mode. Display normalization never alters model elevations.

## Decisions (settled in sharpening)
- **No fallback/imputation; 100% coverage.** Every target cell requires a complete finite real 3DEP bilinear sample. Remove synthetic elevation production mode; controlled uniform/ramp providers remain test-only.
- **Replace immediately and block.** Every engine generation publishes the new grid in `loading`; previous grid is not retained. Error leaves it visible/unrunnable with retry.
- **Gate complete input snapshot.** Play/step/ignite/timer/map/keyboard require current generation `engine.ready` after elevation, LANDFIRE, moisture, and factors settle. Mandatory 3DEP failure is fatal; non-elevation fallback policy stays separately disclosed.
- **Source:** keyless USGS National Map `3DEPElevation/ImageServer/exportImage`; raw Bare Earth, default `ByAttribute / Best` multi-resolution mosaic, F32 GeoTIFF, bilinear elevation, output near grid dimensions, true embedded extent—not point API or server-rendered slope/hillshade.
- **No application cache.** Retry/capture refetches; normal HTTP caching remains.
- **Exclusive modes:** replace `fuelOverlay: boolean` with `displayMode: 'base' | 'fuel' | 'elevation'`. Never blend elevation and fuel. Fire/burn state remains above every mode.
- Mode persists through play/pause/step/reset. Capture/rebuild preserves requested mode; selected ELEVATION shows untinted base map during loading/error, then automatically activates its tint only when current generation reaches ready.
- **Local scale:** min valid target elevation maps to 0 and max to 1; legend explicitly says `ELEVATION · LOCAL SCALE`. Colors are intentionally not comparable across captures. Compute/cache min/max once per ready generation.
- **Viridis palette** (user decision): fixed precomputed Viridis lookup table, no runtime dependency. Standard endpoints `#440154` (low) and `#FDE725` (high); monotonically increasing perceptual lightness. Do not substitute rainbow/red-green terrain colors.
- **Legend ticks:** five evenly spaced values at 0%, 25%, 50%, 75%, 100%, in meters. Endpoints represent actual grid min/max. Increase decimal precision only as needed to keep adjacent rounded labels distinct, capped at two decimals.
- **Flat grid:** one midpoint Viridis swatch and one meter value; no divide-by-zero or repeated five-tick legend.
- Model uses untouched full-precision `grid.elevation`; display colors/LUT indices are derived only for rendering.
- Elevation/slope provenance is LOADING/ERROR until complete installation and LIVE only at ready.

## Acceptance criteria
1. Every generation enters scoped `loading`, makes one bounded keyless raw F32 export request, and exposes `loading | ready | error`, concrete detail, and retry.
2. Store methods—not just UI—guard play/toggle/step/ignite/timer while not ready; playback, map click, and keyboard paths cannot bypass. Controls/status explain loading/error and Capture may supersede pending generation.
3. Provider decodes/resamples into temporary storage; validates TIFF content, single numeric band, finite embedded georeferencing/pixel size, documented meter contract, and every target sample before one atomic elevation-array install.
4. Bilinear sampling uses source pixel-center geometry and true returned extent; every target center requires a complete finite/non-nodata neighborhood. One invalid cell is fatal and reported with invalid count/extents; failed validation leaves destination unchanged.
5. Ready only after current generation’s full `engine.ready`; stale status/success/failure callbacks cannot mutate or unblock current grid.
6. Fetch/timeout/ArcGIS HTTP-200 JSON/non-TIFF/decode/georeference/unit/nodata/coverage failure stops timers, blocks grid, shows concrete reason/retry, and never installs synthetic/partial/previous data.
7. Success surfaces `USGS 3DEP Bare Earth DEM Dynamic`, retrieval time, request/output dimensions, effective spacing, requested/returned extents, min/max meters, and 100% target coverage; elevation/slope becomes LIVE only at ready.
8. Remove production `syntheticElevation`, default callers, selector/source text, and obsolete “regenerate synthetic terrain” REROLL wording. Keep test-only uniform/ramp providers.
9. Mark USGS 3DEP wired with honest best-available multi-resolution, documented-meter, strict-coverage wording; never claim universal 1 m data.
10. Legend replaces FUEL TINT toggle with an accessible three-option `BASE MAP | FUELS | ELEVATION` control backed by one store state/action. BASE has no data tint; FUELS shows categorical LANDFIRE tint/legend; ELEVATION suppresses fuel tint and shows Viridis local-scale tint/legend. Selecting one deactivates the others; fire legend remains present.
11. ELEVATION cannot be newly selected while loading/error. If it was selected before rebuild, control remains selected with LOADING/ERROR indication while map renders untinted; tint and legend activate automatically only after that generation is ready. Mode transitions do not modify simulation state or arrays.
12. Ready ELEVATION maps every cell using cached `(elevation-min)/(max-min)` into a fixed Viridis LUT; exact min/max map to specified palette endpoints, values are clamped, negative/above-prior-range elevations rescale normally, and generation replacement recomputes scale. Flat grids follow the single-swatch rule.
13. Fire/burn pixels remain visually and compositionally above elevation/fuel tint at existing fire opacity/semantics; elevation mode cannot hide active or burned cells.
14. Pure tests cover export URL, HTTP/content errors, GeoTIFF metadata/extent/orientation, bilinear pixel-center interpolation, one-cell nodata/nonfinite/outside failure, atomic preservation, and Viridis normalization/LUT endpoints/flat/negative/clamp/ticks. Store/engine/UI tests cover initial guards, all-provider readiness, success/error/retry/stale generation, exclusive mode transitions, selected elevation across loading→ready/error, grid replacement, legend units/labels, and fire-over-terrain composition. Live default-bbox smoke records response/output/extent/100% coverage/plausible center elevation as evidence only.

## Constraints
- Public keyless browser-direct USGS source; one bounded request/generation, timeout, no proxy/retry loop/key.
- Fail closed at `validElevationCells === grid.size`; no synthetic elevation, hole fill, stale reuse, prior restoration.
- No simulation action consumes layers until all providers settle; network completion timing cannot alter simulation state.
- Reuse `geotiff` and embedded-georeferencing convention; continuous elevation uses bilinear sampling.
- Pin documented meter service contract; reject incompatible metadata when present rather than guessing/converting.
- Non-elevation fallback policy unchanged but must settle/disclose before ready.
- Visualization uses validated local model elevations—not a second USGS image—and cannot mutate/quantize model values.
- Exactly one base-data mode; no fuel/elevation blending. Fire raster remains top composition.
- Viridis mapping and min/max derivation happen on grid ready/change, never per animation frame. Reuse typed texture/color buffers; no per-frame allocations.
- Local scale must be labeled; do not imply cross-area color comparability.
- No app cache, service metadata request, server slope product, hillshade, 3D terrain, contour lines, cursor elevation probe, or slope-formula change in this task.

## Pointers / predicted blast radius
- `src/engine/data/usgs3dep.ts` — export/fetch/F32 GeoTIFF decode/resampling/validation/provenance
- `src/engine/data/synthetic.ts`, `providers.ts`, `sources.ts` — remove production synthetic path; readiness/source contracts
- `src/engine/engine.ts`, `src/engine/factors/slope.ts`, `src/state/store.ts` — readiness/provenance/display mode/min-max
- `src/ui/elevationLayer.ts` or `fireLayer.ts`, `MapView.tsx`, `Legend.tsx` — Viridis texture/composition/mode control/legend
- `src/App.tsx`, `PlaybackBar.tsx`, simulation/factors panels, `StatusBar.tsx`, `src/styles/` — blocked/loading/error/provenance UX
- `src/engine/__tests__/`, `src/ui/__tests__/` — raster/readiness/color/mode/render contracts

_Promoted from idea I3._

## Blast radius (predicted)

- src/engine/data/usgs3dep.ts
- src/engine/data/synthetic.ts
- src/engine/data/providers.ts
- src/engine/data/sources.ts
- src/engine/engine.ts
- src/engine/factors/slope.ts
- src/state/store.ts
- src/App.tsx
- src/ui/elevationLayer.ts
- src/ui/fireLayer.ts
- src/ui/MapView.tsx
- src/ui/Legend.tsx
- src/ui/PlaybackBar.tsx
- src/ui/panels/SimulationPanel.tsx
- src/ui/panels/FactorsPanel.tsx
- src/ui/StatusBar.tsx
- src/styles/
- src/engine/__tests__/
- src/ui/__tests__/
