# emberline model card

This is the single source of truth for what emberline computes, what it
approximates, what it does not model at all, and how to check any of that
yourself. README.md deliberately makes no methodology claims — everything
load-bearing lives here.

Four tables in this document (§3 sources, and — both inside §1 —
the fuel catalog and the cellular-automaton tuning defaults, plus the
engine identity used in §8.2) are generated verbatim
from the same TypeScript modules the engine imports at runtime — never
retyped. They live between `<!-- GENERATED:*:START/END -->` markers and are
maintained by:

```
npm run docs:tables            # regenerate the marked tables from source
npm run docs:tables -- --check # exit non-zero if any marked table is stale
```

`npm test` runs the `--check` path plus a suite (`src/engine/__tests__/docs.test.ts`)
that asserts every frozen disclosure/citation string below is present
verbatim, imported directly from the module that owns it. Changing a
disclosure, a citation, or `ENGINE_IDENTITY.modelVersion` without updating
this file fails that suite.

## Contents

1. [Implemented physics](#1-implemented-physics)
2. [Bibliography](#2-bibliography)
3. [Implemented vs. planned](#3-implemented-vs-planned)
4. [Heuristics and known limits](#4-heuristics-and-known-limits)
5. [Data sources: license, coverage, freshness, fallback](#5-data-sources-license-coverage-freshness-fallback)
6. [Determinism boundaries](#6-determinism-boundaries)
7. [Benchmark](#7-benchmark)
8. [Reproducing a run](#8-reproducing-a-run)

## 1. Implemented physics

Every equation below is implemented; none is a placeholder. "Diagnostic-only"
and "research-only" labels are the framework's own honesty markers, not a
hedge added by this document — they are frozen constants exported by the
modules cited, and this section quotes them verbatim.

### 1.1 Surface fire spread — Rothermel (1972) on Scott & Burgan FBFM40

`src/engine/rothermel.ts` implements the Rothermel surface-fire spread model
(USDA Forest Service Research Paper INT-115) with Albini's 1976 FIREMOD
weighting corrections, driven entirely by the Scott & Burgan (2005) 40-model
fuel catalog (`FUEL_MODELS` below; RMRS-GTR-153 Table 8 loads/SAV/depth).
There is no factor-weighted or crosswalked substitute path — T5 removed the
prior factorized reference-ROS system, and the extension seam
(`SpreadFactor`, `src/engine/factors.ts`) exists only for non-physical
probability gates layered on top of the already-computed Rothermel ignition
probability — road firebreaks, suppression lines, and similar external
gates (see the `roadFirebreakFactor` example in `factors.ts`'s own
registration guide) — never as an alternate spread-rate source. Wind,
slope, fuel, and dead-fuel moisture are explicitly *not* factors:
`factors.ts`'s own docstring states the engine combines them only through
Rothermel (equations above), never through this registry.

Reaction intensity and no-wind/no-slope base rate:

```
IR = Γ′ · w_n · h · η_M · η_s              (Btu ft⁻² min⁻¹, reaction intensity)
R0 = IR · ξ / ρ_b · ε · Q_ig               (ft min⁻¹, base spread rate)
```

Wind/slope coefficients (`φ_w`, `φ_s`) combine vectorially in the cell's
local east/north basis so the front's ellipse is evaluated toward the actual
spread direction, not just parallel to the resultant wind:

```
φ_w = C · U^B · (β/β_op)^(−E)              (dimensionless wind coefficient)
φ_s = 5.275 · β^(−0.3) · (tan φ)²          (dimensionless slope coefficient)
R   = R0 · (1 + φ_w + φ_s)                  (directional spread rate, ft min⁻¹ → m min⁻¹)
```

Wind is capped at the model's own `0.9·IR` effective-wind ceiling before the
length-to-width/eccentricity correction is applied for off-axis directions
(`rothermelSpreadRateMPerMin`, `src/engine/rothermel.ts:279`). Public 10 m
wind is converted to unsheltered midflame wind per Albini & Baughman (1979)
before entering the model. Live herbaceous/live woody moisture is fixed at
the Scott & Burgan documented benchmark of 90% (dynamic herbaceous curing is
not an engine input yet — §3). Units: the fuel catalog and internal
arithmetic are US customary (ft, lb, Btu, min); `src/engine/rothermel.ts` is
the sole SI↔US conversion boundary, and every public function takes/returns
SI (m min⁻¹ spread rate, m s⁻¹ wind, °C, % dry mass moisture).

#### Cellular-automaton tuning defaults

The directional Rothermel rate `R` above feeds the per-neighbor ignition
probability `p = min(spreadScale · minutesPerTick · R · F / (distM ·
CA_GEOMETRY_FACTOR), maxSpreadProb)`, where `F = registry.combined(ctx,
from, to, dir)` is the product of every enabled `SpreadFactor`'s multiplier
(`src/engine/engine.ts:448`; §4 explains `CA_GEOMETRY_FACTOR`). No factor is
registered in the production engine today (`factors: []`,
`src/state/store.ts`), so `F ≡ 1` and the printed rate is Rothermel-only;
registering a factor (e.g. a road firebreak) would multiply this
probability by `F` before the `maxSpreadProb` cap.
`minutesPerTick = cellSizeM / REFERENCE_CELL_M` so the physical rate of
spread is invariant under grid resolution:

<!-- GENERATED:TUNING_DEFAULTS:START -->
| Parameter | Value | Notes |
| --- | --- | --- |
| spreadScale | 1 | dimensionless multiplier on every effective ROS |
| maxSpreadProb | 0.9 | per-tick ignition probability ceiling (CFL-style speed cap) |
| REFERENCE_CELL_M | 62.5 | meters; calibration cell size at which one tick = one simulated minute |
<!-- GENERATED:TUNING_DEFAULTS:END -->

#### Fuel catalog (Scott & Burgan FBFM40)

<!-- GENERATED:FUEL_MODELS:START -->
| FBFM40 code | Key | Label | Group | Burnable | Benchmark ROS (m/min) | Residence (min) |
| --- | --- | --- | --- | --- | --- | --- |
| 91 | NB1 | Urban / developed | developed | no | 0 | 0 |
| 92 | NB2 | Snow / ice | snow | no | 0 | 0 |
| 93 | NB3 | Agriculture | agriculture | no | 0 | 0 |
| 98 | NB8 | Open water | water | no | 0 | 0 |
| 99 | NB9 | Barren / rock | barren | no | 0 | 0 |
| 101 | GR1 | Short sparse dry grass | grass | yes | 4.19 | 2 |
| 102 | GR2 | Low load dry grass | grass | yes | 11.73 | 2 |
| 103 | GR3 | Low load coarse humid grass | grass | yes | 33.53 | 2 |
| 104 | GR4 | Moderate load dry grass | grass | yes | 33.53 | 2 |
| 105 | GR5 | Low load humid grass | grass | yes | 33.53 | 2 |
| 106 | GR6 | Moderate load humid grass | grass | yes | 58.67 | 2 |
| 107 | GR7 | High load dry grass | grass | yes | 33.53 | 2 |
| 108 | GR8 | High load coarse humid grass | grass | yes | 33.53 | 2.5 |
| 109 | GR9 | Very high load humid grass | grass | yes | 58.67 | 2.5 |
| 121 | GS1 | Low load grass-shrub | grass_shrub | yes | 4.19 | 2 |
| 122 | GS2 | Moderate load grass-shrub | grass_shrub | yes | 11.73 | 2 |
| 123 | GS3 | Moderate load humid grass-shrub | grass_shrub | yes | 11.73 | 2 |
| 124 | GS4 | High load humid grass-shrub | grass_shrub | yes | 11.73 | 3 |
| 141 | SH1 | Low load dry shrub | shrub | yes | 0.34 | 3 |
| 142 | SH2 | Moderate load dry shrub | shrub | yes | 1.17 | 4 |
| 143 | SH3 | Moderate load humid shrub | shrub | yes | 1.17 | 4 |
| 144 | SH4 | Low load humid timber-shrub | shrub | yes | 11.73 | 4 |
| 145 | SH5 | High load dry shrub (chaparral) | shrub | yes | 33.53 | 5 |
| 146 | SH6 | Low load humid shrub | shrub | yes | 11.73 | 4 |
| 147 | SH7 | Very high load dry shrub | shrub | yes | 11.73 | 6 |
| 148 | SH8 | High load humid shrub | shrub | yes | 11.73 | 5 |
| 149 | SH9 | Very high load humid shrub | shrub | yes | 11.73 | 6 |
| 161 | TU1 | Light load timber-grass-shrub | timber_understory | yes | 1.17 | 5 |
| 162 | TU2 | Moderate load humid timber-shrub | timber_understory | yes | 4.19 | 5 |
| 163 | TU3 | Moderate load timber-grass-shrub | timber_understory | yes | 11.73 | 5 |
| 164 | TU4 | Dwarf conifer with understory | timber_understory | yes | 4.19 | 5 |
| 165 | TU5 | Very high load timber-shrub | timber_understory | yes | 4.19 | 7 |
| 181 | TL1 | Low load compact conifer litter | timber_litter | yes | 0.34 | 3 |
| 182 | TL2 | Low load broadleaf litter | timber_litter | yes | 0.34 | 3 |
| 183 | TL3 | Moderate load conifer litter | timber_litter | yes | 0.34 | 6 |
| 184 | TL4 | Small downed logs | timber_litter | yes | 1.17 | 8 |
| 185 | TL5 | High load conifer litter | timber_litter | yes | 1.17 | 6 |
| 186 | TL6 | Moderate load broadleaf litter | timber_litter | yes | 4.19 | 4 |
| 187 | TL7 | Large downed logs | timber_litter | yes | 1.17 | 12 |
| 188 | TL8 | Long-needle litter | timber_litter | yes | 4.19 | 5 |
| 189 | TL9 | Very high load broadleaf litter | timber_litter | yes | 4.19 | 6 |
| 201 | SB1 | Low load activity fuel | slash | yes | 4.19 | 8 |
| 202 | SB2 | Moderate load activity fuel | slash | yes | 4.19 | 10 |
| 203 | SB3 | High load activity fuel | slash | yes | 11.73 | 12 |
| 204 | SB4 | High load blowdown | slash | yes | 33.53 | 14 |

_Benchmark ROS is coarse per-model reference metadata (legend/UI only) — it is never used to compute spread; the engine always evaluates the full Rothermel path (see §1) with the cell's actual moisture, wind, and slope. Residence is a heuristic flaming-duration input to the residence-time attack-window calibration described in §4._
<!-- GENERATED:FUEL_MODELS:END -->

### 1.2 Fireline intensity — Byram

Byram's fireline intensity `I = H · w · R` (heat yield per unit consumed
fuel mass × net fuel consumed per unit area × spread rate) is computed
allocation-free from the same moisture-damped heat-of-combustion term the
spread-rate calculation uses, so intensity and spread rate are always
consistent for the same cell state (`byramFirelineIntensityMWPerM`,
`src/engine/rothermel.ts:383`). Units: MW m⁻¹, published in the run's ember
and crown-diagnostic paths; converted explicitly to Van Wagner's kW m⁻¹
threshold unit where needed (`MW_PER_M_TO_KW_PER_M = 1_000`,
`src/engine/crown.ts:12`) rather than sharing an implicit unit.

### 1.3 Crown-fire initiation — Van Wagner (1977), diagnostic-only

`src/engine/crown.ts` evaluates Van Wagner's critical intensity threshold
against the cell's Byram intensity once the frozen surface frontier is
known:

```
Icrit_kW/m = (0.010 × CBH_m)^1.5
```

That is the exact frozen equation string
(`VAN_WAGNER_CRITICAL_INTENSITY_EQUATION`, `src/engine/crown.ts:11`), citing
Van Wagner, C.E. (1977), Conditions for the start and spread of crown fire, Canadian Journal of Forest Research 7:23–34.
(`VAN_WAGNER_1977_CITATION`, `src/engine/crown.ts:10`).

This is **`INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL`**
(`CROWN_INITIATION_DISCLOSURE`, `src/engine/crown.ts:8`, exact string): the
engine classifies each evaluated cell as surface-only, crown-initiated,
canopy-data-unavailable, or rejected, and does exactly nothing else with the
result — no active/passive crown-spread physics, no canopy fuel
consumption, no feedback into the surface Rothermel calculation. Canopy base
height (CBH) comes from LANDFIRE LF2022, evaluated against LF2024
fuel/vegetation rasters; this is a knowingly mismatched vintage pairing,
disclosed as **`MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION`**
(`CROWN_MIXED_VINTAGE_PROVENANCE`, `src/engine/crown.ts:9`, exact string).

### 1.4 Ember spotting transport — Albini, research-only

`src/engine/spotting.ts` proposes nonlocal ignitions as a frozen-frontier
phase, strictly after and separate from local Rothermel spread, using:

- **Emission**: Wickramasinghe, Khan & Moinuddin (2022), *Fire* 5(1),
  doi:10.3390/fire5010006 — Douglas-fir single-tree mean 3.22 pieces MW⁻¹
  s⁻¹ (`DOUGLAS_FIR_EMISSION_PIECES_PER_MW_S`), driving a deterministic
  Poisson emission count (Knuth product method for λ<30, Hörmann's PTRS
  transformed rejection for λ≥30).
- **Transport**: Trucchia et al. (2019), RandomFront 2.3,
  doi:10.5194/gmd-12-69-2019, Eqs. (5)–(12) for landing-distance sampling.
- **Firebrand geometry**: Manzello, Maranghides & Mell (2007),
  doi:10.1071/WF06079, measured a 4 mm mean firebrand diameter;
  RandomFront's spherical 2 mm radius is therefore explicitly a research
  proxy for predominantly cylindrical brands — disclosed as
  **`RESEARCH-ONLY · SPHERICAL-PROXY`**
  (`SPHERICAL_PROXY_DISCLOSURE`, `src/engine/spotting.ts:13`, exact string).

Landing eligibility is gated by LANDFIRE LF2024 Existing Vegetation Type
(EVT) at the **`GROUP-LEVEL ELIGIBILITY`** granularity
(`GROUP_ELIGIBILITY_DISCLOSURE`, `src/engine/spotting.ts:14`, exact
string) — a fixed table of Douglas-fir-dominant EVT classes
(`DOUGLAS_FIR_EVT_ELIGIBILITY`), not per-tree species data.

Fuel-model selection for the Albini transport parameters uses an explicit
FBFM40→Albini approximation, because Albini (1983) and Scott & Burgan (2005)
do not publish a direct crosswalk between the two catalogs. This carries its
own disclosure, **`FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION`**
(`FBFM40_ALBINI_APPROXIMATION_DISCLOSURE`, `src/engine/spotting.ts:21`,
exact string), and the whole spotting phase is opt-in, off by default, and
uses an isolated, source-addressed RNG stream so enabling it never perturbs
local spread determinism (§6).

### 1.5 Dead-fuel moisture — Nelson/NFDRS4

`src/engine/data/nelson.ts` ports the NFDRS4 reference implementation of
Nelson (2000) as modified by Bevins (2005):
`FireLab NFDRS4 DeadFuelMoisture, commit c6368b0f317fff33ab5358b95078919fa25d5550, deadfuelmoisture.cpp`
(`NELSON_REFERENCE`). The pipeline conditions a 72-hour hourly weather
lookback (temperature, relative humidity, precipitation, shortwave
radiation — `NELSON_LOOKBACK_HOURS = 72`) through the NFDRS4 stick-moisture
state machine (adsorption/desorption/condensation/evaporation/rainfall/
stagnation) seeded from a first-hour equilibrium-moisture initialization,
producing typed 1 h/10 h/100 h percent-dry-mass moisture that feeds the
Rothermel path directly — there is no untyped or ad-hoc moisture
representation anywhere in the hot path.

### 1.6 Terrain wind — 3-D mass-consistent solve

`src/engine/data/windField.ts` solves a Sherman/Forthofer-style
weighted-minimum-norm mass-consistent wind field on a terrain-following σ
mesh: boundary winds (from NOAA NBM) on every level, vertical velocity from
terrain no-penetration, and a 7-point sparse Poisson system for the
continuity Lagrange multiplier solved by deterministic
diagonally-preconditioned conjugate gradients — the weighted gradient
correction is the minimum-norm change satisfying discrete continuity
`D(u, v, w) = 0`. Surface roughness/displacement inputs come from:

- **Forest canopy**: Raupach (1994) drag-partition roughness/displacement
  (*Boundary-Layer Meteorology* 71), as implemented by Floors et al.
  (Eqs. 5–8): `a = √(2·c_d1·λ)`, `b = (1−e⁻ᵃ)/a`, `d/h = 1−b`,
  `γ = u*/U_h = min(√(C_S + C_R·λ), γ_max)`, `z0/h = b·e^(−κ/γ − Ψ_h)`,
  with frontal area index `λ = LAI/2`.
- **Non-forest land cover**: a fixed roughness table per class
  (shrub/grass/crop/urban/snow/bare), Floors et al. (2021, *Wind Energy
  Science* 6:1379).
- **Open water**: the Charnock (1955) relation, iterated to convergence;
  explicitly labeled an inland-water approximation
  (`Charnock-1955-inland-water-approximation`), since Charnock is a neutral
  open-ocean wave-roughness relation.

Raw NBM boundary wind is comparison-only; the published field is always the
solved 10 m diagnostic output, disclosed in the run manifest as *"NBM ~2.5 km
boundary gradients; solved 10 m diagnostic output, not a 30 m observation or
forecast; mass-consistent, not CFD/eddy accurate."*

## 2. Bibliography

- Rothermel, R.C. (1972). *A mathematical model for predicting fire spread
  in wildland fuels.* USDA Forest Service Research Paper INT-115.
- Albini, F.A. (1976). *Estimating Wildfire Behavior and Effects*
  (FIREMOD weighting corrections). USDA Forest Service General Technical
  Report INT-30.
- Scott, J.H. & Burgan, R.E. (2005). *Standard Fire Behavior Fuel Models: A
  Comprehensive Set for Use with Rothermel's Surface Fire Spread Model.*
  USDA Forest Service RMRS-GTR-153.
- Albini, F.A. & Baughman, R.G. (1979). *Estimating Windspeeds for
  Predicting Wildland Fire Behavior.* USDA Forest Service Research Paper
  INT-221 (midflame wind conversion).
- Van Wagner, C.E. (1977). Conditions for the start and spread of crown
  fire. *Canadian Journal of Forest Research* 7:23–34.
- Wickramasinghe, A., Khan, N. & Moinuddin, K. (2022). Determination of
  firebrand generation rate from a laboratory-scale experiment. *Fire*
  5(1). doi:10.3390/fire5010006.
- Trucchia, A., Fiorucci, P., Rachiele, F., Negro, D. & Tonini, M. (2019).
  RandomFront 2.3: a fire spread model for research and predictive
  applications. *Geoscientific Model Development* 12, 69–86.
  doi:10.5194/gmd-12-69-2019.
- Manzello, S.L., Maranghides, A. & Mell, W.E. (2007). Firebrand generation
  from burning vegetation. *International Journal of Wildland Fire* 16(4).
  doi:10.1071/WF06079.
- Nelson, R.M. Jr. (2000), as modified by Bevins, C.D. (2005). NFDRS4
  dead-fuel-moisture model; ported from FireLab NFDRS4
  (commit `c6368b0f317fff33ab5358b95078919fa25d5550`, `deadfuelmoisture.cpp`).
- Raupach, M.R. (1994). Simplified expressions for vegetation roughness
  length and zero-plane displacement as functions of canopy height and area
  index. *Boundary-Layer Meteorology* 71.
- Floors, R. et al. (2021). Roughness length and displacement height
  parameterization (forest Eqs. 5–8 and non-forest roughness table).
  *Wind Energy Science* 6:1379.
- Charnock, H. (1955). Wind stress on a water surface. *Quarterly Journal of
  the Royal Meteorological Society* 81(350).
- Sherman/Forthofer weighted-minimum-norm mass-consistent diagnostic wind
  field method, as implemented in `src/engine/data/windField.ts:133-140`
  (equation and solver documented inline; no external citation object is
  bound in-repo beyond the method name).
- LANDFIRE LF2024 EVT CONUS legend, 2025-06-27 (Douglas-fir EVT eligibility
  table, `src/engine/spotting.ts`).
- USGS GeoMAC per-incident timestamped fire perimeter archive — see §7 and
  `src/engine/__fixtures__/historical/evidence/LICENSE.md` for full license
  evidence and archival provenance.

## 3. Implemented vs. planned

Generated from `PUBLIC_SOURCES` (`src/engine/data/sources.ts`) — `status`
is the mechanical source of truth for "implemented" (`wired`) vs. "planned":

<!-- GENERATED:PUBLIC_SOURCES:START -->
| Key | Name | Status | Provides | Consumer | URL |
| --- | --- | --- | --- | --- | --- |
| open-meteo | Open-Meteo Forecast API | wired | Wind speed/direction, RH, temperature (no API key) | wind speed/direction → Rothermel midflame wind & ember transport; RH/temperature → heuristic risk score only | https://open-meteo.com/ |
| usgs-3dep | USGS 3DEP Elevation | wired | Best-available multi-resolution Bare Earth DEM · documented meters · strict 100% target coverage | mandatory elevation provider → slope factor | https://www.usgs.gov/3d-elevation-program |
| landfire | LANDFIRE LF2024 FBFM40 | wired | 40 Scott & Burgan fire behavior fuel models (ImageServer GeoTIFF); FBFM40→Albini selection is an approximation, not a direct cited crosswalk | fuel provider → fuel factor (synthetic fallback offline); research-only spotting approximation, not an operational prediction | https://landfire.gov/fuel/fbfm40 |
| landfire-evt | LANDFIRE LF2024 Existing Vegetation Type | wired | 30 m thematic EVT ecological groups; mandatory Douglas-fir GROUP-LEVEL ELIGIBILITY companion to FBFM40; FBFM40→Albini selection is an approximation, not a direct cited crosswalk | research-only spherical-proxy ember spotting eligibility; FBFM40→Albini approximation is not an operational spotting prediction | https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer |
| nasa-firms | NASA FIRMS Active Fire | wired | Satellite fire detections (VIIRS active-fire CSV, keyless static per-region download — no API key; file-import only, not CORS-enabled for live fetch) | ignition seeding from operator-reviewed detections (Detections mode) | https://firms.modaps.eosdis.nasa.gov/ |
| nws | NOAA / NWS API | planned | Fire weather watches, red flag warnings, gridded forecasts | risk index calibration & alerting | https://www.weather.gov/documentation/services-web-api |
<!-- GENERATED:PUBLIC_SOURCES:END -->

Board cross-references, phrased without promising delivery:

- **Ensemble mode** (implemented) varies only simulated weather-driven
  spread across members via an independent `simSeed` stream (§6); further
  ensemble summary statistics beyond the current per-member ignition
  markers are a possible future direction, not committed.
- **Detections mode** (implemented) seeds ignitions from operator-reviewed
  NASA FIRMS CSV imports (file-only, no live fetch). A live/keyed FIRMS
  fetch path is not implemented and not currently planned.
- **NWS-calibrated risk index** (planned): the convergence risk chip (§4)
  is presently an uncalibrated heuristic; once the NOAA/NWS `nws` source
  above is wired, calibrating it against NFDRS outputs is the intended next
  step — no delivery timeline is implied.

## 4. Heuristics and known limits

Every item below is a heuristic or approximation labeled as such in the
running application, not a physics result:

- **Convergence risk chip** — `src/engine/risk.ts` computes *"a HEURISTIC
  composite of the currently active environmental drivers, meant to flag
  when factors are stacking up (hot + dry + windy). It is NOT an official
  fire danger rating; once NWS / gridMET feeds are wired this should be
  calibrated against NFDRS outputs."* (exact doc comment, `risk.ts:3-8`).
  It is a weighted linear blend of normalized wind/dryness/heat with no
  physical calibration target today.
- **Residence-time attack-window calibration** — the engine's per-fuel
  "attack window" (how many ticks a source keeps proposing ignition to a
  neighbor) is *duration calibration only*: it is derived once at
  construction from each fuel's benchmark 6/7/8% no-wind/no-slope Rothermel
  ROS plus the catalog's flaming residence time
  (`src/engine/engine.ts:175-187`, exact comment: *"Attack window per fuel:
  traversal at the documented 6/7/8% benchmark no-wind/no-slope Rothermel
  ROS, plus the catalog flaming residence. This is duration calibration
  only; every spread attempt uses its actual cell moisture, wind, and slope
  through the same Rothermel path below."*). The catalog's own
  `rosMPerMin`/`residenceMin` fields (§1.1 table) are themselves
  heuristic — residence time in particular is documented as *"a heuristic
  per carrier type"* (`src/engine/types.ts:83`), not a measured
  per-fuel-model constant.
- **CA geometry factor** — the 8-neighborhood cellular automaton divides
  every pairwise ignition probability by `CA_GEOMETRY_FACTOR = 1 + √2`
  (`src/engine/engine.ts:71`) to correct for the forward cardinal + two
  forward-diagonal neighbors jointly attacking one frontier cell (each
  diagonal contributing `1/√2` the per-meter hazard of a cardinal), so raw
  pair probabilities would otherwise advance the front `(1 + √2)×` faster
  than the calibrated single-pair rate. It is an 8-neighborhood CA geometry
  correction, not a physical spread-rate term.
- **Calibration state** — none of the above three heuristics is calibrated
  against an external fire-danger or fire-behavior dataset today; §7's
  benchmark evaluates *overall replay accuracy* against observed GeoMAC
  perimeters, not these heuristics individually.
- **FBFM40→Albini spotting approximation** (§1.4) and the **spherical
  ember proxy** (§1.4) are research-only by explicit disclosure, never an
  operational spotting prediction.
- **Van Wagner crown initiation** (§1.3) is diagnostic-only — it changes no
  simulated fire behavior.

## 5. Data sources: license, coverage, freshness, fallback

See §3 for the generated source catalog (key, status, provides, consumer,
URL, mechanically derived from `PUBLIC_SOURCES`). This section adds the
license/freshness/fallback context that catalog's schema does not carry:

| Source | License | Freshness | Coverage |
| --- | --- | --- | --- |
| Open-Meteo Forecast API | CC-BY-4.0 (attribution: "weather data by Open-Meteo.com"; recorded per the T7 fixture's `weather.json` acquisition) | Coarse forecast timeline, resolved once per tick from the live/manual `EnvironmentField` | Global forecast grid, snapped to nearest model cell |
| USGS 3DEP Elevation | U.S. Government work — public domain | Static terrain; re-fetched per generation, mandatory strict 100% target coverage | CONUS best-available multi-resolution bare-earth DEM |
| LANDFIRE LF2024 FBFM40 / EVT | U.S. Government work — public domain (LANDFIRE data policy) | Static per-vintage raster (LF2024) | CONUS, 30 m |
| LANDFIRE LF2022 CBH | U.S. Government work — public domain (LANDFIRE data policy) | Static per-vintage raster (LF2022 — a known older vintage than the LF2024 fuel/EVT it is paired with, §1.3) | CONUS, 30 m |
| gridMET 100-hour dead fuel moisture | Public domain (CC0), UC Merced / Northwest Knowledge Network | `VERIFIED ≤48H` by default; an explicit opt-in `DEGRADED ≤72H` policy is available and marked *"NOT FOR OPERATIONAL DECISIONS"* in the UI (`DEGRADED_GRIDMET_MAX_AGE_MS = 72h`, `src/engine/data/moistureStorage.ts:5`) | Contiguous United States gridMET ~4 km grid |
| NASA FIRMS Active Fire (VIIRS) | U.S. Government (NASA) work — consistent with the public-domain posture of the other U.S. Government sources cataloged here; no separate license-evidence artifact is committed for FIRMS the way §7 commits one for GeoMAC | File-import only — operator-supplied CSV, not live-fetched (keyless, no CORS support for live fetch) | Whatever region/time window the imported CSV covers |
| NOAA / NWS API | Not yet wired (`planned`) — expected U.S. Government public domain per weather.gov data policy, not independently verified in-repo | n/a | n/a |

**Fallback semantics.** Every run's `RunManifest.fallbackDecision` is one of
three schema values (`src/engine/data/runManifest.ts:79`):

1. **`none`** — live inputs (`inputProfile: 'live'`); the ordinary path.
2. **`operator-captured-profile`** — an explicit, previously-saved complete
   offline profile (`inputProfile: 'offline-fallback'`), selected only when
   an operator deliberately retries offline after a live failure
   (`retryOfflineFallback`, SimulationPanel "RETRY OFFLINE"). Never a
   silent/automatic substitution.
3. **`imported-bundle`** — reserved by the schema for a re-imported
   portable run bundle carrying its own fallback provenance; the current
   import path (`importRunBundle`, §8) replays the manifest exactly as
   captured at export time, so an imported bundle's `fallbackDecision`
   reflects whatever it was *when exported* (`none` or
   `operator-captured-profile`), not rewritten to `imported-bundle` on
   import.

Live inputs that fail validation never replace an already-published run —
the prior runnable generation is retained and the failure surfaces in the
panel's `RECOVERY` control (`RETRY LIVE` / `CANCEL`).

## 6. Determinism boundaries

- **Seed-stream separation.** Every RNG derivation site branches from
  `grid.simSeed` through `deriveSeed`, never sharing a single global stream:
  the sequential local-spread stream (`mulberry32(deriveSeed(simSeed, 0))`,
  reseeded identically on `reset()`), the counter-addressed local-spread
  stream used only while spotting is active
  (`deriveSeed(deriveSeed(simSeed, tick+1), pairIndex)`, so enabling/
  disabling spotting never perturbs the disabled-case sequential stream —
  byte-for-byte identical to the pre-spotting engine), and the per-source
  ember stream (`deriveSeed(deriveSeed(simSeed, 0x454d4245), tick·size+from)`).
  An optional `simSeed` override, defaulting to the terrain/input `seed`
  when absent, lets Ensemble members vary only simulated weather-driven
  spread while terrain, moisture, and wind snapshots — and today's live
  streams — stay bit-identical across members.
- **Canonical-JSON identity.** Run manifests are hashed and compared via
  `canonicalJson`/`canonicalRunManifest` (`src/engine/data/runManifest.ts`),
  which normalizes key ordering before serializing — two manifests with the
  same logical content always canonicalize to the same bytes regardless of
  property insertion order, so manifest identity (and the export/import
  round-trip in §8) does not depend on incidental object-literal ordering.
- **±10% cross-platform float tolerance.** The held-out benchmark ratchet
  (§7) is *"purely a cross-platform floating-point guard on an otherwise
  deterministic replay; every bound remains violable"*
  (`RATCHET.md`): floors are `measured × 0.9`, ceilings are
  `measured × 1.1`. This exists because IEEE-754 arithmetic can differ in
  the last bits across JS engines/CPUs for the same deterministic
  computation; it is not a statement that the model itself is only 90%
  reproducible, and it never compensates across independent metrics (no
  composite score exists — each of IoU, boundary distance, and arrival
  timing is checked independently).
- **What is *not* covered by these guarantees**: wall-clock timestamps
  (`createdMs`, `capturedAtMs`, provider `retrievedAtMs`) are real time and
  intentionally excluded from the replay-identity contract; only the
  simulated fire state and the normalized/raw artifact bytes are asserted
  deterministic.

## 7. Benchmark

`npm run validate` replays two byte-pinned USGS GeoMAC incidents — training
(Hirz, 2018) and held-out (Delta, 2018-CASHF-001444) — through the ordinary
`SimulationEngine`, entirely offline, and scores the held-out replay against
a committed ratchet. The report's frozen `scope` field states exactly:

> Northern California Douglas-fir forest historical replay benchmark only; not a general-CONUS accuracy claim.

(`HISTORICAL_BENCHMARK_SCOPE`, `src/engine/validation/report.ts:4`,
exact string.)

**Fixtures.** Both incidents are pre-fire LF2016 FBFM40, byte-pinned to
Wayback Machine `id_` captures of the (now-decommissioned) USGS GeoMAC
per-timestamp perimeter archive — a U.S. Government work, public domain
under 17 U.S.C. § 105, with the official GeoMAC FGDC metadata's
`Access_Constraints: None` / `Use_Constraints: None` committed byte-exact as
license evidence (`src/engine/__fixtures__/historical/evidence/LICENSE.md`,
`acquisition.json`, `perimeters_dd83_METADATA.htm`).

**Metrics** (`src/engine/validation/score.ts`, `metrics.ts`): per-timestamp
and macro-averaged IoU between predicted and observed burned extent;
symmetric mean boundary distance (m); arrival-timing mean interval
exceedance (minutes) and within-interval fraction over every observable
cell.

**Current held-out baseline** (`ratchet.json`, seeded 2026-07-16, held-out
fixture `2018-CASHF-001444`):

| Metric | Macro bound |
| --- | --- |
| IoU floor | 0.010147 |
| Boundary distance ceiling (m) | 3675.71 |
| Arrival mean interval exceedance ceiling (min) | 455.07 |
| Arrival within-interval fraction floor | 0.009247 |

**Ratchet semantics.** Every bound is independent — there is no composite
score and no compensation between metrics. Training output is measured for
calibration visibility but never feeds the ratchet. Bounds only ever
tighten (`proposeTightenedHeldOutRatchet` rejects any loosened bound or
fixture-hash change); this is a **regression gate**, not an accuracy claim —
these are an honest v1 statement of model skill on one narrow benchmark.

## 8. Reproducing a run

### 8.1 Export → import replay (in-app)

1. In the **SIMULATION** panel's **PORTABLE RUN ZIP** control, click
   **EXPORT ZIP**. This calls `exportRunBundle`, which writes a
   deterministic, self-contained ZIP: `manifest.json` first (canonical,
   binding every provider/role/path/URL relationship, capture-time
   freshness, and the full normalized weather lattice), then every raw
   source-of-truth artifact referenced by that manifest, single-owner bytes
   only (T9).
2. Click **IMPORT ZIP** (or drop the file on that control) on any run —
   same session or a fresh one. This calls `importRunBundle`, which
   validates the ZIP's central directory and `manifest.json` first-entry
   layout before trusting any entry body, re-parses the manifest through
   the same strict schema gate every manifest goes through (§8.2), and
   replays with `inputProfile: 'imported-replay'` — entirely
   network-isolated, and without touching whatever run was already
   published.
3. Expected result: the replayed run reaches the same simulated fire state
   the export captured, from the same seed and inputs, per §6's
   determinism guarantees. The panel's `REPLAY — NOT CURRENT CONDITIONS`
   banner and `CURRENT PROVENANCE` row (which now also links to this model
   card) make the replay/import state visually unambiguous — never
   presented as a live run.

### 8.2 `ENGINE_IDENTITY` and the manifest parse gate

<!-- GENERATED:ENGINE_IDENTITY:START -->
| Field | Value | Notes |
| --- | --- | --- |
| name | emberline | engine identity name; part of the run-manifest strict parse gate |
| version | 0.1.0 | package version; MUST match CITATION.cff `version` |
| modelVersion | rothermel-1972+albini-spotting-research-v1 | physics/heuristics identifier bound into every run manifest |
<!-- GENERATED:ENGINE_IDENTITY:END -->

Every manifest — freshly built or re-imported — is parsed through
`parseRunManifest`, which requires `engine.name`/`engine.version`/
`engine.modelVersion` to match `ENGINE_IDENTITY` **exactly**
(`src/engine/data/runManifest.ts:311-312`): `engine/model version is
unsupported` otherwise. This is a strict compatibility gate, not a
migration path — a bundle exported by a different `modelVersion` is
refused, not silently reinterpreted under the current physics.

### 8.3 `npm run validate` walkthrough

```
npm run validate
```

runs `scripts/validate.ts` (via `scripts/run.mjs`, the same esbuild-bundle
Node runner used by every script in this repo). It:

1. Loads the two committed, hash-pinned fixture manifests under
   `src/engine/__fixtures__/historical/` — nothing here touches the
   network.
2. Confirms the committed `ratchet.json` is still pinned to the committed
   held-out manifest's hash (refuses to run silently against a stale
   baseline).
3. Replays training and held-out through the ordinary `SimulationEngine`
   headlessly and scores both against observed GeoMAC progression truth.
4. Writes the machine-readable report (`HistoricalValidationReport`, one
   line of JSON — `schemaVersion`, the exact `scope` string from §7,
   training scores, and held-out scores/`ratchetPassed`/`ratchetFailures`)
   to **stdout**, and a concise human summary (`PASS`/`FAIL`, held-out
   IoU/boundary/arrival numbers, and either the ratchet failure list or
   `independent held-out ratchet satisfied`) to **stderr**.
5. Exits **0** if every independent held-out bound passes, **1** otherwise
   (including a stale-ratchet-hash refusal).

### 8.4 Verifying this document

```
npm run docs:tables -- --check
npm test
```

The first regenerates nothing and only checks; the second additionally
asserts every frozen disclosure/citation string in §1–§7 is present in this
file verbatim. Both exit non-zero the moment code and documentation
disagree.
