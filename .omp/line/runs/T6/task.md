# T6 — Implement deterministic ember spotting and downwind transport

Status: building

## Goal
Add a deterministic, nonlocal ember-spotting proposal phase to the surface-fire engine so wind-driven fire can ignite receptive burnable cells beyond the eight-cell neighbourhood. The v1 chain is: the existing Rothermel fuel/moisture/wind path → a typed Byram fireline-intensity result → Wickramasinghe, Khan & Moinuddin (2022) Douglas-fir emission rate → Trucchia et al. (2019) RandomFront 2.3 conditional landing-distance law, capped by Albini (1983) INT-RP-309 maximum potential distance → landing-cell receptivity.

## User value
A simulation can reproducibly produce and expose downwind spot ignitions across an unburned gap, road, water body, or other local-spread barrier when source fire behaviour and landing conditions support it. Operators can distinguish local spread from spot ignition, see whether a source cell is calibrated, and inspect recent source-to-landing outcomes without retaining unbounded history.

## Acceptance criteria

### Physical and data contracts
- `rothermel.ts` exposes one explicit, typed Byram fireline-intensity result in SI `MW m⁻¹`; spotting consumes it and does not recalculate Rothermel or introduce a second local-spread model.
- Implement Albini (1983), *Potential Spotting Distance from Wind-Driven Surface Fires*, USDA FS Research Paper INT-RP-309, for maximum potential transport distance. Code-facing metadata and numerical tests record equations, constants, unit conversions, surface-fire assumptions, and domain limits.
- Implement the Wickramasinghe, Khan & Moinuddin (2022), *Fire* 5(1), DOI `10.3390/fire5010006`, Douglas-fir single-tree expected emission rate: `3.22 pieces MW⁻¹ s⁻¹`. For a burning source cell, expected candidate count is `λ = 3.22 × I_MW_PER_M × activeFrontLengthM × tickSeconds`; `activeFrontLengthM` is exactly `grid.cellSizeM`. Convert `λ` to an integer count with a documented allocation-free Poisson sampler on the dedicated ember RNG stream.
- Implement Trucchia et al. (2019), *RandomFront 2.3*, DOI `10.5194/gmd-12-69-2019`, as the conditional along-wind landing law. Use its lognormal parameterization and published constants: `ρa=1.2 kg m⁻³`, `ρf=542 kg m⁻³`, `Cd=0.45`, `zp=0.45`, `g=9.8 m s⁻²`, and `Hc=18.620 MJ kg⁻¹`; derive `μ` and `σ` by its published equations from source intensity and local wind. Use `r=0.002 m`, the radius from the 4 mm mean diameter measured for 5.2 m Douglas-fir trees by Manzello, Maranghides & Mell (2007), *International Journal of Wildland Fire* 16, 458–462, DOI `10.1071/WF06079`.
- RandomFront treats that radius as spherical even though the cited Douglas-fir firebrands are predominantly cylindrical. This geometry mismatch is never hidden: code-facing provenance, selected-source UI, legend/status text, and recorded diagnostics label the transport path `RESEARCH-ONLY · SPHERICAL-PROXY`.
- Each candidate samples the **conditional** RandomFront lognormal distribution on `[0, Dmax]` using inverse-CDF truncation, where `Dmax` is the per-source Albini distance. This has no retry loop and no extrapolation beyond Albini. Zero/invalid intensity, no usable local wind, nonpositive `Dmax`, non-finite intermediate, or an out-of-domain source produces no candidate/landing and an explicit diagnostic reason.
- Obtain source eligibility from a mandatory LANDFIRE LF2024 EVT provider using `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer`, paired with the existing LF2024 FBFM40 source. Reuse the project’s ArcGIS `exportImage` GeoTIFF/georeferencing convention; require documented `30 m` native resolution, `S16` thematic values, nodata `-9999`, valid georeferencing/content type, and complete coverage for every burnable simulation cell. EVT fetch/decode/coverage failure makes spotting unavailable; it must never fall back to an inferred eligibility map.
- Commit a versioned immutable LF2024 EVT eligibility table containing code, official class name, official description/source URL, and citation. A code is eligible only if that official description names Douglas-fir as a dominant or co-dominant. The UI calls this `GROUP-LEVEL ELIGIBILITY`, never direct per-pixel species observation. Every other EVT/FBFM40 source class produces exactly zero candidates and is `UNCALIBRATED`; no nearest-class or fuel-group approximation is allowed.

### Determinism, proposal semantics, and ignition
- Derive a dedicated ember RNG stream solely from the simulation seed. Results are invariant to burning-array order, neighbour iteration order, render timing, and unrelated random streams.
- At each tick, snapshot the tick-start burning frontier. Evaluate local eight-neighbour spread and nonlocal ember proposals from that frozen frontier in separate phases. Commit each target once after both phases. New ignitions cannot spread until the next tick.
- Record same-tick success attribution as `local`, `ember`, or `both`; no mechanism wins because of traversal or phase ordering. For `both`, preserve the successful local and ember diagnostic evidence.
- Keep ember generation/proposal work outside the existing per-neighbour Rothermel hot path. Existing local spread remains allocation-free and unchanged when spotting is disabled or unavailable.
- A trajectory may overfly roads, water, developed/barren terrain, and unburned gaps. A candidate can ignite only an in-bounds target in `Fuel` state with a burnable fuel model. Burning, burned, water, developed, barren, and out-of-bounds targets reject it.
- Existing and future road/suppression probability gates apply at the landing cell. Intervening barriers do not block a trajectory.

### Diagnostics and presentation
- Maintain a per-cell last-ignition attribution/source raster for rendering and a fixed-capacity, allocation-free typed-array ring of **4,096** recent ember events. Each event records tick, source cell, landing cell, downwind distance, Byram intensity, wind, calibration/transport provenance, and rejection or ignition outcome. On capacity overflow, overwrite oldest entries deterministically.
- Add an independently enableable spotting control. It exposes provider/loading/ready/unavailable status, LF2024 EVT provenance, eligible/uncalibrated coverage, the `GROUP-LEVEL ELIGIBILITY` qualifier, and the `RESEARCH-ONLY · SPHERICAL-PROXY` transport qualifier.
- Render the attribution raster without breaking existing fire-state precedence or ordinary incremental fire-tick uploads. Provide an inspectable bounded-event diagnostic view/source-to-landing form.

### Required verification
- Albini maximum-distance reference vectors and unit/tolerance checks.
- Wickramasinghe rate vectors, including `λ` conversion from `MW m⁻¹ × m` to `MW`, and deterministic Poisson sampler vectors/boundaries.
- RandomFront `μ`/`σ`, inverse-CDF truncation, zero/invalid parameter, and `Dmax` cap vectors; assertions cover its constants and the Douglas-fir 2 mm spherical proxy disclosure.
- LF2024 EVT request, GeoTIFF decode/georeferencing, S16/nodata, response failure, coverage failure, valid/invalid official allowlist-code, and uncalibrated-source tests.
- Zero-wind/no-ember, source-intensity gating, downwind bias, hard geographic bounds, overflight/barrier jumps, target receptivity, landing-cell suppression/road gates, disabled/unavailable fallback behaviour, and ordinary local-spread preservation tests.
- Same-tick local/ember/both conflict tests, no same-tick cascade, exact fixed-seed replay, invariance under source/neighbor traversal reordering, and 4,096-event ring overwrite tests.
- Store and UI tests cover readiness/error, control state, qualifiers/provenance, class coverage, attribution rendering, and fire-over-data precedence.

## Constraints
- Idea shaping is complete; no implementation begins until the human promotes the ready idea.
- This is a new nonlocal ignition mechanism, not a factor on local Rothermel ROS and not a replacement for Rothermel.
- Keep simulation deterministic; preserve local-spread behaviour with spotting disabled; avoid allocation in the existing per-neighbour spread-attempt path.
- The model must not claim operational fire-spotting prediction outside the cited sources’ domains. The emitted rate is Douglas-fir single-tree calibration. EVT eligibility is an ecological-group proxy. RandomFront transport is a disclosed spherical-firebrand research proxy.
- No API key, mutable runtime calibration service, synthetic/provisional rate, synthetic/provisional distance curve, unbounded diagnostics, or source-eligibility fallback is permitted.

## Pointers
- `src/engine/rothermel.ts` — typed Byram output from the existing verified Rothermel path.
- `src/engine/types.ts`, `src/engine/grid.ts`, `src/engine/engine.ts` — fire state, moisture/fuel contracts, proposal phase, deterministic sequencing, attribution, and typed diagnostic storage.
- `src/engine/data/landfire.ts`, `src/engine/data/providers.ts`, `src/engine/data/sources.ts` — established LANDFIRE ArcGIS requests, provider readiness, source provenance, and GeoTIFF mapping patterns; add EVT beside them rather than a parallel convention.
- `src/engine/factors.ts` — add a sibling nonlocal proposal seam; do not overload `SpreadFactor`.
- `src/engine/rng.ts` — derive/isolate the ember stream.
- `src/state/store.ts`, `src/ui/fireLayer.ts`, `src/ui/Legend.tsx`, `src/ui/StatusBar.tsx`, `src/ui/panels/SimulationPanel.tsx` — toggle, readiness, qualifiers, diagnostics, and layer rendering.
- `src/engine/__tests__/`, `src/state/__tests__/`, `src/ui/__tests__/` — deterministic physics, data provider, integration, state, and presentation contracts.

## Sources
- Albini (1983) INT-RP-309: `https://www.frames.gov/documents/behaveplus/publications/Albini_1983_INT-RP-309_ocr.pdf`.
- Wickramasinghe, Khan & Moinuddin (2022): `https://doi.org/10.3390/fire5010006`.
- Trucchia et al. (2019): `https://doi.org/10.5194/gmd-12-69-2019`.
- Manzello, Maranghides & Mell (2007): `https://doi.org/10.1071/WF06079`.
- LF2024 EVT service: `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer`.
