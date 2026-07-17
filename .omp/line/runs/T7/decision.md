# T7 decisions — GeoMAC fixture rework

## Source choice (human-authorized alternative)

Observed progression truth is the **USGS GeoMAC per-incident timestamped
perimeter shapefile archive** (rmgsc.cr.usgs.gov, decommissioned), fetched as
byte-exact Wayback Machine `id_` captures and committed. Chosen over
NIFC/EGP ArcGIS services because it is a USGS product (US Government work,
public domain) with an explicit FGDC constraint statement, immutable committed
bytes instead of a mutable feature service, and per-timestamp incident files.

- License evidence committed: `evidence/perimeters_dd83_METADATA.htm`
  (`Access_Constraints: None` / `Use_Constraints: None`, contact geomac@usgs.gov),
  sha256 `26854845…78a0d6a0f`-verified against the dispatch dossier, plus
  ScienceBase item `5d810421e4b0c4f70d053c32` as archive identification.
- All six perimeter zips matched the predecessor's recorded byte sizes and
  SHA-256 prefixes exactly (dossier recorded prefixes, not suffixes).
- Third Delta artifact: `ca_delta_20180907_0535_dd83.zip` (Wayback ts
  20210429172223), the next chronological capture after the two dossier-listed
  zips; enumerated via the CDX query in the dossier.
- DBF attributes verified in-repo during prep: incident IDs `2018-CASHF-001223`
  (Hirz) / `2018-CASHF-001444` (Delta), IRWIN GUIDs, and `perDatTime` equal to
  the filename datetime for every artifact (Etc/UTC convention).

## Grid resolution / size budget

- Hirz (training): 101×88 @ 60 m (~5.3×6.1 km padded 500 m), tick 1 min.
- Delta (held-out): 118×140 @ 120 m (~14.2×16.8 km padded 500 m), tick 1 min.
- Tick is 1 minute because observed snapshot offsets from CAL FIRE ignition
  (275/2342/3765 min and 130/429/2024 min) share no useful common divisor and
  the replay requires integer-tick alignment.
- Committed fixture budget: 2.3 MB total, dominated by verbatim raw GeoTIFF
  captures (constraint prefers exact raw bytes over re-encoded derivatives).
- CRS: per-incident local equirectangular plane (recorded anchor + metres/deg)
  so manifest rasterization and the engine's linear lat/lon grid share exactly
  the same cell centres; observed rings stored at centimetre precision.

## Engine inputs

- Terrain: USGS 3DEP F32 export through the repo's own request/collar/strict
  bilinear path (`build3depExportRequest`/`decode3depGeoTiff`/`resample3depElevation`).
- Fuel: LANDFIRE **LF2016** FBFM40 (pre-fire vintage is mandatory; later
  vintages encode the 2018 burn scars) through `applyFbfmRaster`; 0 unknown
  cells in both fixtures; dominant fuel TU5 (Douglas-fir mixed conifer).
- Moisture: gridMET fm100 NetCDF subset decoded/selected/bilinearly sampled by
  the repo gridMET path (100 h per cell); 1 h/10 h from the repo NFDRS4 Nelson
  port conditioned on 73 h of Open-Meteo ERA5 archive weather at the grid
  centroid, uniform across the grid (extent ≤ 17 km; documented reduction).
- Weather: ConstantEnvironmentField (the gate-green replay harness contract):
  scalar-mean temp/RH/speed and speed-weighted vector-mean FROM direction over
  [ignition, horizon], recorded with CC-BY-4.0 attribution.
- Ignition: Delta uses the CAL FIRE-recorded point (40.9425,-122.43); Hirz has
  no recorded point, so the first-perimeter centroid is used; both snap
  deterministically to the nearest burnable cell inside the first observed
  perimeter and are recorded as `ignitionCell` in the manifest.
- Replay horizon: final observation + 360 min — the documented non-arrival
  penalty budget (never simulated, only scored).

## Schema changes (authorized source-neutral rename)

- `egpIncidentId` → `incidentId`; EGP portal check removed; provenance gained
  `source` + `sourceUrl`; observations record original URL, exact Wayback
  capture URL, and BOTH filename and DBF attribute datetimes.
- `PolygonGeometry` extended from a single ring to GeoJSON-style ring arrays
  with even-odd rasterization: real GeoMAC perimeters carry up to 26 rings
  (islands + holes); collapsing them would have discarded observation truth.
- Manifest additions needed for replay wiring: `ignitionCell`, `seed`,
  `grid.bbox` (WGS84 extent backing the engine grid config).

## Ratchet baseline

Seeded once via `scripts/seedHeldOutBaseline.ts` (refuses overwrite; training
never read). Measured held-out scores recorded in `RATCHET.md` and above the
committed `ratchet.json`, pinned to the held-out manifest hash. Tolerances are
RELATIVE (±10%) so every bound stays violable even at small magnitudes —
absolute margins would have produced unfailable floors of 0. Measured v1 skill
is modest (held-out macro IoU 0.0113; Delta's first observed perimeter is
already ~15 k acres 130 min after recorded ignition, far above the engine's
representable front speed) — the benchmark reports this honestly; the ratchet
prevents regression and claims nothing more.

## Other deviations / notes

- `validate.mjs` (fail-closed stub) replaced by `scripts/validate.ts` +
  `scripts/run.mjs` (esbuild bundle runner; esbuild is already a vite dep).
- Added `@types/node` devDependency and `"node"` in tsconfig `types` so the
  committed-fixture integrity tests can hash real bytes under vitest/tsc.
- Delta 22:01Z first perimeter is only 130 min after CAL FIRE ignition at
  15 k acres — retained verbatim as recorded evidence (per the prior Carr
  decision: an evidence-quality warning, not a datum to normalize away).
- Offline reproducibility verified: second prep run performed zero fetches and
  reproduced every derived byte identically.
