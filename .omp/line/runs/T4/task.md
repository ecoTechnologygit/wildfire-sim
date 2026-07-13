# T4 — Integrate and map live CONUS dead-fuel moisture

status: queued · rework: 0 · created: 2026-07-13T02:24:07.364Z

## Spec

## Goal
Integrate replayable, spatially varying 1-hour, 10-hour, and 100-hour dead-fuel moisture into the production Rothermel spread engine, replacing the all-zero production moisture provider. Use gridMET as the direct 100-hour source and NFDRS 2016 Nelson dead-fuel-moisture conditioning over Open-Meteo NCEP NBM CONUS hourly temperature, relative humidity, precipitation, and shortwave radiation to derive the faster 1-hour and 10-hour classes. Persist exact source inputs locally for same-browser moisture-input replay and provide a selectable map of all three moisture classes with freshness, coverage, valid-time, and provenance disclosure.

User value: within the lower 48 United States, fire behavior and the visible moisture map respond to observed drying and wetting patterns rather than one manually selected humidity value, while a retained local snapshot can reproduce the same moisture arrays after reload without relying on mutable upstream responses.

This task depends on a separately completed engine task that replaces the current reference-ROS × independent-factor model with a verified Rothermel implementation and defines a typed 1-hour/10-hour/100-hour dead-moisture input contract. I4 must not temporarily feed live moisture through the current generic multiplier.

## Acceptance criteria

- The Rothermel prerequisite is complete and its typed 1-hour/10-hour/100-hour moisture contract is the only production path used by I4; the old ambient-RH heuristic and generic `1 - grid.moisture` multiplier are absent rather than retained as a second model.
- gridMET 100-hour moisture is fetched from `https://thredds.northwestknowledge.net/thredds/ncss/agg_met_fm100_1979_CurrentYear_CONUS.nc` using a bbox/time NCSS request for `dead_fuel_moisture_100hr` with `accept=netcdf`. Production code validates NetCDF Classic structure, WGS84 axes, `%` units, `scale_factor=0.1`, and packed `_FillValue`/`missing_value=32767` before installing any array.
- gridMET’s approximately 4 km CONUS coverage and daily cadence are recorded in code-facing metadata. Decoded 100-hour values use percent dry mass; values outside the accepted NFDRS operational interval 0–40% are invalid rather than silently normalized. gridMET 1000-hour moisture is not requested or passed to surface-fire Rothermel.
- For a requested UTC hour bracketed by two available gridMET days, 100-hour moisture is linearly interpolated per source cell by elapsed UTC fraction; an exact gridMET timestamp uses that day unchanged. At the newest live edge, the newest day is held constant only while it remains within the 48-hour freshness limit; no trend is extrapolated. Requests before the archive, after the fresh newest-day window, or without a required bracket fail.
- The gridMET request includes a one-source-cell collar around the simulation bbox. Each simulation cell center is bilinearly sampled from four decoded source-cell centers with correct north-to-south row orientation. All four corners must be finite and valid for a burnable target; there is no weight renormalization across nodata, nearest-neighbor hole fill, boundary clamping, or geographic extrapolation.
- 1-hour and 10-hour moisture are derived with the cited NFDRS 2016 Nelson physical model using Open-Meteo `models=ncep_nbm_conus` UTC hourly `temperature_2m`, `relative_humidity_2m`, `precipitation`, and `shortwave_radiation`. Adsorption/desorption, solar heating, rainfall, condensation, and evaporation follow the selected reference implementation rather than an ad hoc equilibrium multiplier.
- Nelson conditioning starts 72 complete UTC hours before the requested valid hour, initializes each derived class at the model’s equilibrium moisture for the first hour, and advances through every complete UTC hour to the requested hour. Missing hours are errors, not silently skipped or interpolated.
- Nelson runs once per point on an edge-inclusive Open-Meteo lattice covering the simulation bbox. Completed 1-hour/10-hour values are then bilinearly sampled to simulation cell centers. Every required lattice corner must be valid; there is no extrapolation or interpolation through missing weather/derived values.
- Derived values remain in percent dry mass and enforce the Nelson model limits: 0–85% for 1-hour and 0–60% for 10-hour moisture. Non-finite intermediate/output values fail the provider; physical model saturation at an upper bound is valid and is not nodata.
- Nelson implementation tests use published or independently generated reference vectors with explicit numerical tolerances, including drying, adsorption, sustained rain/saturation, post-rain drying, and the end of the 72-hour initialization boundary.
- Open-Meteo requests use the named NCEP NBM CONUS product and UTC hourly timeline rather than depending on the user’s manual/live weather selection. Returned coordinates, units, complete timeline, nonnegative precipitation/shortwave radiation, and source-variable ranges are validated before conditioning.
- Geographic/temporal interpolation tests cover exact source centers, fractional positions, north/south row orientation, each source-grid edge, missing corners, exact daily/hourly timestamps, midpoint interpolation, newest-day hold at exactly 48 hours, and rejection immediately beyond every spatial/temporal boundary.
- Every cell/class exposes provenance distinguishing direct gridMET 100-hour values from Open-Meteo/Nelson-derived 1-hour/10-hour values; no derived class is presented as directly observed or directly published by gridMET.
- Requests outside the lower-48 source coverage fail with a clear unsupported-geography state; this task does not claim or synthesize global moisture coverage.
- A new live run selects the latest complete UTC hour as the 1-hour/10-hour valid time. It is fresh only while that hour is no more than 2 hours old and the selected gridMET 100-hour valid day is no more than 48 hours old. Exceeding either threshold blocks readiness and identifies the stale class/source.
- The UI displays the 1-hour/10-hour valid hour, gridMET 100-hour valid day, each age, and the resulting composite fresh/stale state. Explicit moisture replay is exempt from current-age freshness checks, is visibly labeled `REPLAY`, and uses only retained source bytes identified by the manifest.
- A new live run is ready only when every LANDFIRE-burnable cell has valid 1-hour, 10-hour, and 100-hour values from one complete fresh composite snapshot. Nodata over nonburnable cells is excluded from required coverage; nodata over any burnable cell, incomplete source history, unsupported coverage, decode/validation failure, or network failure blocks readiness with a source-specific error.
- No live failure path substitutes zero moisture, manual relative humidity, synthetic values, partial arrays, nearest cached data, or a previous run’s snapshot. A retained snapshot may be used only when explicitly replaying that exact snapshot identity.
- Before a new live engine reports ready, one IndexedDB transaction stores the versioned manifest and exact gridMET NetCDF/Open-Meteo response bytes under content hashes. Storage/quota/transaction failure blocks readiness; an in-memory-only live result is not presented as replayable.
- The manifest records requested simulation time, selected source valid times, full request identities, source payload hashes, Nelson implementation/version, complete grid geometry/sampling contract, and schema version. Replay restores/requires that exact grid geometry, reads only retained bytes, verifies hashes/schema, reruns decode/interpolation/conditioning, and produces byte-equivalent 1-hour/10-hour/100-hour arrays without network access.
- Device-local snapshots survive reload on the same browser profile and remain until explicit deletion or browser eviction. If retained bytes are missing, corrupt, evicted, or schema-incompatible, replay reports `SNAPSHOT UNAVAILABLE`; it never substitutes a current upstream response. Deletion removes the manifest and transactionally removes payload blobs no remaining manifest references.
- The replay control lists local moisture snapshots by valid time, bbox, and snapshot identity and supports explicit replay/delete actions. It is labeled as moisture-input replay and does not claim to restore fuel/elevation/weather, ignition/fire state, RNG position, or a complete simulation run. Cross-device/cloud replay and portable export/import are out of scope.
- `DisplayMode` gains one exclusive dead-fuel-moisture mode with a 1-hour/10-hour/100-hour class selector. The map renders the selected prepared array using a fixed, documented percent-dry-mass color scale for that class (1-hour 0–85%, 10-hour 0–60%, 100-hour 0–40%); nonburnable cells are transparent/masked, and burning/burned fire state retains visual precedence.
- The moisture legend names the selected class, `% dry mass` units, direct versus derived provenance, and its valid time. Changing class or snapshot triggers one full raster repaint; ordinary fire ticks preserve the existing incremental hot-path behavior and do not recompute moisture colors.
- Store/UI state exposes provider loading/ready/error/replay-unavailable status, composite valid time, both source ages, burnable-cell coverage, direct-versus-derived provenance, selected moisture class, and local snapshot identity. The StatusBar reports coverage/freshness; the map legend reports the selected raster’s scale and source.
- Provider and integration tests cover dry, saturated, missing, and all geographic/temporal boundary values; rain-driven wetting; initialization/lookback boundaries; both freshness thresholds; nodata on burnable versus nonburnable cells; unsupported geography; network/decode/storage failures; retained-byte replay after reload; hash/schema rejection; snapshot deletion/reference counting; correct delivery of all three moisture classes to Rothermel; fixed legend endpoints; class switching; nonburnable masking; and fire-over-data rendering precedence.

## Constraints

- Idea shaping only; implementation must not begin until promotion.
- I4 is the live-data/derivation/replay/presentation task. Implementing or numerically validating Rothermel itself belongs to a separate prerequisite task.
- Production scope is CONUS only, aligned with the existing LANDFIRE fuel and USGS 3DEP elevation dependencies. Global fuel-moisture support and replacement of those sources are out of scope.
- Public production access must require no user API key or paid service.
- gridMET is the direct 100-hour source. Open-Meteo NCEP NBM CONUS plus NFDRS 2016 Nelson conditioning is the fixed derivation path for 1-hour/10-hour moisture; manual UI weather is not an input to this provider.
- Production moisture is mandatory and fail-closed. Only explicit replay may use a retained exact snapshot; there is no last-known-good fallback for a new live run.
- Freshness is class-specific: at most 48 hours for gridMET 100-hour and at most 2 hours for Nelson 1-hour/10-hour inputs.
- Replay persistence is same-browser-profile IndexedDB and guarantees only moisture-input reconstruction. Full simulation persistence, cross-device/cloud persistence, and export/import are out of scope; browser eviction remains an explicitly surfaced limitation.
- Moisture units at the Rothermel boundary and map legend are percent dry mass. Validation/conversion and class-specific bounds happen once during provider preparation.
- Per-tick spread remains allocation-free; network fetch, NetCDF decoding, reprojection, interpolation, Nelson integration, hashing, color-scale construction, and provenance construction occur during provider preparation or explicit full invalidation—not during spread attempts.
- The versioned composite manifest plus content-addressed exact source payloads, not fetch time or a mutable “latest” URL, are the replay identity.

## Pointers

- `src/engine/grid.ts:35-72` — current single generic moisture array; replace with the prerequisite’s typed 1-hour/10-hour/100-hour arrays
- `src/engine/data/providers.ts:13-33` — provider contract lacks snapshot/provenance return data
- `src/engine/data/synthetic.ts:40-46` — all-zero production moisture provider to replace; controlled fixture providers remain useful for tests
- `src/engine/data/openMeteo.ts` — existing keyless hourly lattice integration to extend with precipitation, shortwave radiation, named model, 72-hour lookback, and exact-payload snapshot inputs
- `src/engine/factors/moisture.ts:3-24` — current heuristic must be removed by the prerequisite, not reused by I4
- `src/engine/types.ts:41-178`, `src/engine/engine.ts:220-238` — evidence for the separate Rothermel prerequisite
- `src/state/store.ts:15-77,121-176` — provider/replay status, moisture class, snapshot controls, and display state
- `src/ui/fireLayer.ts:54-99,184-188` — add moisture tint composition and selected-class reference while preserving fire precedence/incremental uploads
- `src/ui/Legend.tsx`, `src/ui/StatusBar.tsx`, `src/ui/MapView.tsx`, `src/ui/panels/SimulationPanel.tsx` — class selector, fixed scale, freshness, coverage, provenance, local replay/delete, and replay availability
- `src/engine/__tests__`, `src/state/__tests__`, `src/ui/__tests__` — provider, interpolation, Nelson, storage/replay, integration, status, rendering, and presentation tests
- `package.json`, `package-lock.json` — add browser-compatible NetCDF Classic and IndexedDB test dependencies only if existing platform APIs/helpers are insufficient
- gridMET catalog: `https://water.usgs.gov/catalog/datasets/ef98187e-8703-4ec6-afc1-4dbc72c9d6d8/`
- gridMET NCSS metadata: `https://thredds.northwestknowledge.net/thredds/ncss/agg_met_fm100_1979_CurrentYear_CONUS.nc/dataset.xml`
- NFDRS description: `https://www.wildfire.gov/page/national-fire-danger-rating-system`
- Nelson (2000) catalog: `https://www.frames.gov/catalog/4793`
- Open-Meteo API: `https://open-meteo.com/en/docs`

_Promoted from idea I4._

## Human answer (2026-07-13T03:07:03.722Z)

T5 has landed at `9c1815f7`. It replaces the factorized spread path with the verified Rothermel implementation, removes the ambient-RH/generic moisture model, and establishes the typed 1-hour/10-hour/100-hour percent-dry-mass contract required by T4. Proceed with T4 only through that contract.

## Blast radius (predicted)

- package.json
- package-lock.json
- src/engine/data/
- src/engine/grid.ts
- src/engine/data/providers.ts
- src/engine/engine.ts
- src/state/store.ts
- src/ui/fireLayer.ts
- src/ui/MapView.tsx
- src/ui/Legend.tsx
- src/ui/StatusBar.tsx
- src/ui/panels/SimulationPanel.tsx
- src/engine/__tests__/
- src/state/__tests__/
- src/ui/__tests__/
