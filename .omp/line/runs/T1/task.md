# T1 — Open-Meteo LIVE mode with per-cell forecast weather

status: building · rework: 0 · created: 2026-07-12T01:09:25.690Z

## Spec

# Open-Meteo LIVE mode with per-cell forecast weather

## Pitch — what & why
The Environment panel is manual-only while the data catalog promises Open-Meteo. A single global or fire-centroid weather value is inaccurate when a front spans terrain or multiple fires occupy different parts of the grid: wind affects spread nonlinearly, so averaging locations can create conditions that exist nowhere and suppress dangerous local wind. LIVE mode should expose the forecast as a spatial field sampled where each burning cell spreads.

## Goal
FETCH LIVE retrieves current conditions plus a 7-day hourly Open-Meteo forecast on a coarse lattice covering the captured simulation bbox. While LIVE, the engine samples temporally and spatially interpolated wind speed/direction, RH, and temperature once per burning source cell and uses that local environment for its neighbor spread attempts. MANUAL mode remains the same behavior expressed as a constant environment field. The UI reports the most hazardous active-front sample without altering the per-cell model. Mark the Open-Meteo catalog source `wired`.

## Decisions (settled)
- **Per-cell field, not centroid/global env** (accuracy-first user decision). Do not add a burning centroid as the atmospheric coupling and do not use a store-side per-tick `setEnv` follow loop.
- **Lazy field, not full-grid weather rasters.** Resolve forecast values at coarse sample points once per tick, then bilinearly sample once per burning source cell; reuse that sample for its up-to-eight neighbor attempts. Target complexity: O(samples + burning cells), allocation-free in the spread hot path.
- **Dynamic sampling density:** approximately 3 km spacing across the bbox, including bbox edges and center where geometry permits, capped at Open-Meteo's 100-location batch limit. Do not hard-code 5×5 for every bbox and do not claim resolution beyond the underlying forecast model.
- **Temporal behavior:** forecast hour 0 ↔ sim tick 0; sim minutes = `tick × minutesPerTick`; smooth hourly interpolation; hold final values beyond the 7-day horizon. Reset rewinds to forecast hour 0.
- **Spatial behavior:** temporal interpolation at coarse samples first, then spatial bilinear interpolation at source-cell location. Wind direction uses shortest-arc circular interpolation at every blend (350°→10° crosses 0°).
- **Manual behavior:** existing controls configure a constant field. Any manual env edit switches LIVE → MANUAL and freezes the currently displayed values plus the edit as the new constant field.
- **Grid rebuild:** capture-area and reroll rebuilds switch to MANUAL; the fetched field is invalidated and requires one-click refetch. Uniform rule, no reroll special case.
- **Tick ownership:** field sampling happens inside `SimulationEngine.step()` before factor evaluation, not in Zustand after `onTick`; engine behavior stays deterministic and works without UI/store wiring.
- **Factor semantics:** `InfluenceContext.env` is local to the current burning source cell. Reuse it for adjacent targets because simulation cells (~30 m default) are far below forecast spatial resolution.
- **LIVE readout:** show the weather from the currently burning cell with the highest heuristic convergence-risk score, labeled `ACTIVE-FRONT MAX`; with no burning cells, show grid-center weather labeled `GRID CENTER`. This is a display summary only, never an input substituted for the local field.
- **Current modeling limits stay explicit:** Open-Meteo RH drives the existing ambient-RH heuristic; it is not dead-fuel moisture. Air temperature currently affects the displayed risk index, not spread probability.

## Acceptance criteria
1. FETCH LIVE issues one batched Open-Meteo request for a dynamically generated ~3 km lattice covering the current bbox, capped at 100 locations, requesting current plus 7-day hourly wind speed/direction, RH, and temperature; success activates LIVE without disabling controls.
2. At each engine tick in LIVE mode, forecast samples are temporally resolved once, then local env is spatially sampled once per burning source cell and reused for all its neighbor spread attempts. Simulation correctness requires no store/onTick feedback loop.
3. Two simultaneously burning regions under different forecast samples receive different wind and RH influences in the same tick. An engine behavior test demonstrates spatially divergent spread; a constant-field equivalence test demonstrates unchanged deterministic MANUAL behavior.
4. Temporal/spatial interpolation is smooth: linear for speed/RH/temp; shortest-arc circular for wind direction; coordinates clamp to lattice edges; sim times clamp before start and hold final values beyond the forecast horizon.
5. Reset while LIVE rewinds forecast time to hour 0. Editing any env control switches to MANUAL and creates a constant field from the displayed sample plus the edit. Grid rebuild invalidates LIVE and returns to MANUAL.
6. Fetch failure (offline, timeout, malformed payload, or partial multi-location response) leaves the active field and displayed env untouched, shows a visible error, and does not impair manual operation.
7. While LIVE with active fire, the panel and risk/status UI display the highest-risk burning-cell weather and label it `ACTIVE-FRONT MAX`; before ignition/after extinction they display grid-center weather labeled `GRID CENTER`. Selection occurs during the existing per-burning-cell sampling pass; no second weather scan.
8. `src/engine/data/sources.ts` marks `open-meteo` as `wired`; wind and moisture factor source labels reflect LIVE-capable Open-Meteo data.
9. Pure tests cover batched URL/lattice generation; response validation and unit mapping (`wind_speed_unit=ms`, meteorological from-degrees, RH %, °C); time interpolation; spatial bilinear interpolation; circular wind wrap; edge/horizon clamping; malformed/partial responses.
10. Hot-path verification shows no per-spread-attempt object allocation, no risk-result allocation per burning cell, and no per-tick materialization of full-grid weather arrays. Weather work scales with coarse samples + burning cells, not total grid cells or neighbor attempts.

## Constraints
- No API key or server component; direct client-side fetch with timeout, following the LANDFIRE failure/status pattern. One HTTP request per FETCH LIVE action.
- Preserve deterministic engine execution for a given seed, forecast field, and action sequence; field behavior cannot depend on Zustand or wall-clock progression after fetch.
- Preserve current manual simulations through a constant-field implementation; no compatibility shim or parallel scalar-vs-field execution path.
- Keep factor hot paths allocation-free. Temporally resolve the coarse lattice once per tick; do not repeat temporal interpolation independently in wind and moisture factors.
- Track active-front maximum risk allocation-free during the same source-cell loop (e.g. scalar score helper + copy into reusable representative-env storage); create at most the final UI `RiskIndex` object once per tick.
- Do not claim Open-Meteo RH is fuel moisture or that point downscaling creates 30 m atmospheric resolution.
- Request batched `latitude`/`longitude`, `current`, `hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m`, `wind_speed_unit=ms`, and `forecast_days=7`; verify wind convention against `WindDial` semantics.

## Pointers / predicted blast radius
- `src/engine/data/openMeteo.ts` — new: dynamic lattice and batched URL, fetch/validation, forecast field, temporal/spatial interpolation
- `src/engine/data/sources.ts` — Open-Meteo `wired`
- `src/engine/types.ts` — environment-field/provider contract and representative-env output
- `src/engine/engine.ts` — select constant/live field; sample once per burning source; track active-front max during same pass
- `src/engine/factors.ts` — document/enforce source-local `ctx.env`
- `src/engine/factors/wind.ts` — remove global object-identity cache assumption; consume local wind allocation-free
- `src/engine/factors/moisture.ts` — verify local RH behavior and provenance
- `src/engine/risk.ts` — allocation-free scalar scoring helper plus existing UI result wrapper
- `src/state/store.ts` — fetch/status/mode orchestration and representative display env; no tick-follow feedback loop
- `src/ui/panels/EnvironmentPanel.tsx` — FETCH LIVE, status/error/provenance, `ACTIVE-FRONT MAX` / `GRID CENTER` label
- `src/engine/__tests__/` — provider/interpolation tests, constant-field equivalence, spatial-divergence behavior, determinism/hot-path checks

_Promoted from idea I2._

## Blast radius (predicted)

- src/engine/data/openMeteo.ts
- src/engine/data/sources.ts
- src/engine/types.ts
- src/engine/engine.ts
- src/engine/factors.ts
- src/engine/factors/wind.ts
- src/engine/factors/moisture.ts
- src/engine/risk.ts
- src/state/store.ts
- src/ui/panels/EnvironmentPanel.tsx
- src/engine/__tests__/
