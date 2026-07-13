# T4 decision record

## Source composition
The provider uses exactly two immutable response payloads: gridMET NCSS NetCDF Classic for direct 100-hour moisture and Open-Meteo `ncep_nbm_conus` JSON for the 73-point (initial boundary plus 72 complete UTC advances) Nelson history. The latest complete UTC hour is selected once during preparation. gridMET is interpolated in UTC only when bracketed; the newest value is held without trend only through 48 hours. No manual weather state enters conditioning.

## Validation and sampling
The CDF-1 reader is intentionally narrow rather than a general NetCDF abstraction: it validates the published variable, `time,lat,lon` shape, WGS84 axis units, percent units, 0.1 packing, both 32767 fill attributes, monotonic axes, and bounds before exposing values. Both source products are normalized to south-first regular grids, then sampled at simulation-cell centers with a four-corner, edge-inclusive bilinear contract. Any invalid corner poisons a burnable target; nonburnable targets may remain masked. Fuel/elevation preparation remains concurrent, but moisture is sequenced after fuel so burnability coverage is authoritative.

## Physical model
The hourly conditioner uses the Nelson/NFDRS adsorption and desorption equilibrium boundaries, solar surface heating, class-specific exponential time constants, rain saturation, nighttime condensation, and subsequent evaporation. State and output remain percent oven-dry mass and are capped only at the physical 85%/60% class limits. This is preparation-only work; Rothermel continues to read T5's three typed arrays allocation-free.

## Replay
IndexedDB has manifest and content-addressed payload stores. SHA-256 is computed over exact response bytes; one read-write transaction stores both blobs and the versioned manifest before arrays install/readiness. Replay performs no fetch, verifies schema/hash/geometry/request identity/Nelson version/source valid times, reruns the same decode/conditioning/sampling path, and surfaces every replay failure as `SNAPSHOT UNAVAILABLE`. Deletion reference-counts hashes across manifests.

## Presentation
Moisture is one exclusive display mode with a separate 1h/10h/100h selector. Class changes emit the existing full invalidation event; ordinary ticks continue to repaint only active/changed fire cells. Fixed endpoint scales are 0–85%, 0–60%, and 0–40%; nonburnable cells are transparent and fire/burned state is composed first. Legend and status use provider metadata rather than reconstructing provenance during ticks.

## Alternatives rejected
- Generic NetCDF packages: unnecessary weight for the required CDF-1 surface and less explicit metadata enforcement.
- Previous/cached/live fallback: violates fail-closed source identity and reproducibility.
- Nearest-neighbor or nodata weight renormalization: conceals source holes.
- Storing prepared arrays only: cannot prove or rerun conditioning from exact upstream bytes.
- Per-cell Open-Meteo requests or per-tick conditioning: exceeds request limits and violates the hot-path contract.
