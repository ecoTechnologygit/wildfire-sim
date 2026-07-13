# T4 final decision record

## Scientific model and source roles
The conditioner remains the faithful TypeScript translation of FireLab NFDRS4 `DeadFuelMoisture` 1.0.0 at commit `c6368b0f317fff33ab5358b95078919fa25d5550` (`deadfuelmoisture.cpp`/`.h`), identified upstream as Nelson (2000) modified by Bevins (2005). It preserves the NFDRS4 0.2 cm and 0.64 cm sticks, radial nodes, diffusion, rain/condensation/evaporation/sorption transitions, and reference update order. The independent clang++ vectors remain at `reference-vectors.json` with a $10^{-9}$ percent-dry-mass tolerance. gridMET remains the direct 100-hour source; Open-Meteo `ncep_nbm_conus` plus that pinned model remains the derived 1-hour/10-hour path.

## Actual gridMET NCSS CDF-1 contract
A 3,596-byte response was captured from the exact `dead_fuel_moisture_100hr&accept=netcdf` NCSS endpoint for Denver, 2026-07-09 through 2026-07-11. The exact request, SHA-256, response metadata, offsets, dimensions, values, packing types/cardinalities, and layout are recorded in `gridmet-ncss-layout.json`; the exact response is checked in as `src/engine/__tests__/fixtures/gridmet-ncss-denver-2026-07-09_11.cdf` and drives both `decodeGridMet` and the live provider.

The observed NCSS response is CDF-1 with `numrecs = 0`, fixed dimensions `day=3, lat=4, lon=4`, and four fixed-size variables. The target data variable is `NC_FLOAT` containing integer packed codes, while `_FillValue` and `missing_value` are each exactly one `NC_SHORT` 32767 and `scale_factor`/`add_offset` are each exactly one `NC_DOUBLE` (0.1/0). That distinction is intentional: accepting a numerically equal float fill attribute would no longer match the actual endpoint contract. Production rejects nonzero `numrecs`, any unlimited dimension, variable/header overlap, pairwise aligned variable-extent overlap, invalid sizes/offsets/alignment, non-WGS84 or out-of-range axes, irregular axes, wrong packing types/cardinalities, or mismatched coordinate metadata before reading the target raster.

A broad NetCDF library was rejected because it would obscure these dataset-specific structural and typed-metadata invariants. Supporting unobserved record-variable layouts was rejected: the retained endpoint evidence proves the production request currently returns a legal fixed-variable CDF-1 file with `numrecs=0`, and fail-closed rejection makes any upstream layout change explicit rather than silently misreading it.

## Authoritative source domain and collar
The source domain is the mainland ring containing Colorado from the U.S. Census Bureau 2024 Cartographic Boundary national 1:5,000,000 shapefile (`cb_2024_us_nation_5m`). The original government archive is retained in the run directory with its SHA-256, and extraction/generalization evidence is in `conus-domain-reference.json`. Its 18,194-point mainland ring is Douglas-Peucker generalized at a maximum 0.005° perpendicular error and encoded at 0.00001° precision, retaining 6,033 points. The maximum simplification error is under 0.56 km, over eight times finer than a gridMET 1/24° cell.

The full one-gridMET-cell-expanded rectangle—not merely four points—is required to be inside this same polygon: all collar corners must be inside and no authoritative boundary segment may cross a collar edge. This excludes ocean and international crossings, including concave coastal cases. Alaska, Hawaii, islands, Canada, Mexico, and ocean are intentionally unsupported; lake holes are not modeled as geography exclusions, while source nodata still fails burnable-cell coverage.

## NBM snapping and coverage
Open-Meteo documents NBM CONUS at 2.5 km (`https://open-meteo.com/en/docs/gfs-api#data_sources`). Coordinate identity therefore permits half one native cell, plus 0.0001° for API coordinate serialization: latitude `0.011328889687387711°`; longitude `0.017354662814646427°`, computed at the source domain's worst-case 49.4°N conversion. This is about 1.26 km and rejects a full-cell displacement. The exact math and behavioral boundary cases are recorded in `nbm-snap-reference.json`.

Returned locations must still be unique, ordered, regular, south-first/west-first, and within the per-axis envelope. In addition, the returned lattice must geographically contain every simulation target cell center. Equality and one-nanodegree inside pass for each axis; one nanodegree outside and a regular inward shift that loses a target center fail.

## Failure metadata and source labels
`selectGridMetAt` retains its fail-closed stale rejection, but its typed freshness error carries the newest valid day, age, and latest grid. Preparation uses that grid only to finish staged coverage/provenance calculation, records complete known status, then throws before persistence or installation. Thus the natural `requested - newest > 48h` path reports gridMET day, age, 100%/actual coverage, burnable counts, and direct/derived provenance instead of dashes.

Sampling labels are class/source specific: `1-hour Open-Meteo NBM/NFDRS4 Nelson`, `10-hour Open-Meteo NBM/NFDRS4 Nelson`, and `100-hour gridMET`. NBM target-coverage errors name both affected derived classes independently; a gridMET four-corner hole names only the direct 100-hour source. No failure installs staged arrays.

## Canonical replay and transactional deletion
Schema-2 identity is now exactly `m2-${requested ISO}-${gridMET SHA-256 first 12}-${NBM SHA-256 first 12}`. Runtime parsing first validates aligned source times and full 64-character hashes, derives the canonical identity, then requires byte-for-byte equality with `manifest.id`. Syntactically valid IDs with a false timestamp, grid hash prefix, or NBM hash prefix cannot load or replay.

The actual `fake-indexeddb` adapter tests inspect both object-store keysets. Two canonical manifests at different requested hours share the same two blobs; deleting one retains both blob keys, and deleting the final reference commits with zero manifest keys and zero payload keys. The existing forced second-put quota failure still proves the manifest and both payload writes abort together. Reload continues to verify full hashes/lengths and reconstruct byte-identical arrays without fetches.

## Exactly one replay raster replacement
A replay keeps the current target geometry, so `rebuild` no longer emits the immediate `grid` event for replay. The new engine remains loading and invisible to the raster until retained sources finish; `wireReady` then emits the sole `invalidate`. A store-to-real-`FireRasterLayer` integration test observes exactly one `invalidate`, one scheduled full CPU repaint, and one full WebGL `texSubImage2D` upload for the replay action. Ordinary grid replacements still emit `grid`; moisture-class changes still emit one `invalidate`; tick tests retain dirty-band/front-only uploads.

## Residual risks
- The live NCSS service can change its writer metadata or layout. Such a change now fails closed; a new captured fixture and explicit contract decision would be required.
- The Census cartographic boundary is an authoritative political/coastal domain approximation, not gridMET's per-cell nodata mask. Burnable-cell four-corner validation remains the final source-availability check.
- Open-Meteo may change NBM resolution or coordinate serialization. The named-model resolution is pinned in the run evidence; a change beyond the half-cell envelope fails rather than reassigning distant points.
