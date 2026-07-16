# T10 — Add Van Wagner crown-fire initiation and crown spread

status: queued · rework: 0 · created: 2026-07-16T01:17:47.280Z

## Spec

## Goal
Add a deterministic LF2022 canopy-base-height and Van Wagner (1977) crown-fire initiation layer that classifies eligible burning sources as surface-only or crown-initiated without changing their rate of spread.

## User value
Timber simulations can expose whether source surface intensity and canopy-base height meet a documented crown-initiation threshold, show the data/provenance behind that decision, and avoid representing crown spread as an undocumented multiplier.

## Acceptance criteria
- Use the official `LF2022_CBH_CONUS` LANDFIRE ImageServer as the mandatory canopy-base-height provider: `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2022/LF2022_CBH_CONUS/ImageServer`.
- Validate documented service metadata and export response: 30 m native resolution, thematic S16, nodata `-9999`, valid georeferencing/content type, complete burnable-cell coverage, and documented CBH unit conversion. Missing/invalid coverage makes crown classification unavailable; it never guesses canopy base height.
- Pair LF2022 CBH with LF2024 FBFM40/EVT only with explicit `MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION` provenance in provider status, source inspection, diagnostics, legend/status, and exported records.
- Implement Van Wagner (1977) primary crown-initiation threshold `Icrit = (0.010 × CBH_m)^1.5` in kW m⁻¹. Convert the typed Rothermel Byram result from MW m⁻¹ explicitly; record equations, constants, units, source citation, and reference vectors.
- Evaluate each frozen-frontier burning source deterministically. Valid sources are classified as `surface-only` or `crown-initiated`; invalid canopy/intensity inputs emit an explicit diagnostic reason. Classification changes no surface ROS, local spread probability, ember emission, cell-state transition, canopy consumption, or crown spread.
- Maintain an allocation-free per-cell last-evaluated crown-classification/source raster for rendering/inspection and a fixed-capacity typed-array ring of 4,096 recent crown-threshold events. Each event records tick, source cell, CBH, Byram intensity, critical intensity, classification/rejection reason, and mixed-vintage provenance. Overflow overwrites oldest entries deterministically.
- Render crown diagnostics without breaking fire-state precedence or ordinary incremental fire-tick uploads. Show an inspectable bounded-event view and prominently label it `INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL`.
- Preserve deterministic frozen-frontier proposal/commit semantics and allocation-free local surface ROS.
- Add Van Wagner reference/unit vectors, threshold-boundary tests, provider request/GeoTIFF/georeferencing/S16/nodata/coverage tests, deterministic source-order replay, 4,096-ring overwrite tests, surface-only behavior preservation tests, and store/UI provider/error/mixed-vintage/raster-precedence/diagnostic tests.

## Constraints
- Future-task shaping only; do not implement in this idea.
- V1 is initiation classification only. It must not change ROS, flame propagation, canopy consumption, ember emission, or implement active/passive crown spread.
- Van Wagner initiation alone does not define crown-fire spread. A later task requires a named, cited crown-spread model and separate calibration/domain review.
- Do not create an undocumented crown multiplier or a second Rothermel surface model.
- Crown classification fails closed for missing/invalid CBH inputs and exposes its research/domain limitations.
- Mixed LF2022/LF2024 data vintages must never be hidden or presented as temporally matched stand conditions.

## Pointers
- `src/engine/rothermel.ts:344-405` — typed Byram intensity seam.
- `src/engine/engine.ts` — frozen-frontier sequencing and source evaluation.
- `src/engine/grid.ts`, `src/engine/types.ts` — canopy/classification/ring contracts.
- `src/engine/data/providers.ts`, `src/engine/data/landfireCbh.ts` — new provider lifecycle/provenance convention.
- `src/state/store.ts` — provider readiness, current crown diagnostics, and toggle/status state.
- `src/ui/fireLayer.ts`, `src/ui/Legend.tsx`, `src/ui/StatusBar.tsx`, `src/ui/panels/SimulationPanel.tsx` — diagnostic rendering, qualifiers, and inspection.
- `src/engine/__tests__/`, `src/state/__tests__/`, `src/ui/__tests__/` — physics/provider/state/presentation contracts.

## Evidence
- Van Wagner (1977), *Conditions for the start and spread of crown fire*, Canadian Journal of Forest Research.
- `src/engine/rothermel.ts:344-405`
- `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2022/LF2022_CBH_CONUS/ImageServer?f=pjson` — official 30 m S16 CBH service, `-9999` nodata.

_Decisions: v1 is deterministic Van Wagner (1977) initiation classification only; it changes no spread behavior and defers active/passive crown spread. The only required canopy input is LF2022 CBH, explicitly disclosed alongside LF2024 fuel/vegetation inputs. Results persist as a last-evaluated diagnostic raster plus deterministic 4,096-event ring, never a crown-spread cell state._

_Promoted from idea I10._

## Blast radius (predicted)

- src/engine/rothermel.ts
- src/engine/engine.ts
- src/engine/grid.ts
- src/engine/types.ts
- src/engine/data/providers.ts
- src/engine/data/landfireCbh.ts
- src/engine/data/
- src/state/store.ts
- src/ui/fireLayer.ts
- src/ui/Legend.tsx
- src/ui/StatusBar.tsx
- src/ui/panels/SimulationPanel.tsx
- src/engine/__tests__/
- src/state/__tests__/
- src/ui/__tests__/
