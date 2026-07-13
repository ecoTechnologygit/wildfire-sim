# T4 handoff
1. The exact 2026-07-09..11 gridMET NCSS CDF-1 capture, SHA/request/layout, and `numrecs=0` proof are in `fixtures/gridmet-ncss-denver-2026-07-09_11.cdf` and `gridmet-ncss-layout.json`.
2. NCSS output is fixed `day,lat,lon`: target `NC_FLOAT` packed codes; fill/missing are scalar `NC_SHORT`; scale/add-offset scalar `NC_DOUBLE`; changing a type/cardinality must fail.
3. CONUS uses Census CB2024 nation 5m mainland at 0.005° maximum simplification error; the retained source/archive proof is `conus-domain-reference.json`; test the full collar rectangle, not only corners.
4. NBM tolerance is half its documented 2.5 km cell plus 0.0001° serialization (`0.011328889687387711°` lat, `0.017354662814646427°` lon at 49.4°N); see `nbm-snap-reference.json`.
5. `GridMetFreshnessError` carries the latest grid/day/age so staged coverage/provenance survives natural newest-day stale failure; it must still throw before persistence/install.
6. Burnable holes must name `1-hour ... Nelson`, `10-hour ... Nelson`, or `100-hour gridMET`; never restore the generic three-class error.
7. Snapshot IDs are canonical time plus grid/NBM hash prefixes; all three components are runtime checked before replay.
8. Actual IndexedDB deletion tests inspect keys: a shared delete retains both blobs and the final delete leaves zero payload keys; quota abort remains atomic.
9. Replay preserves geometry and emits no eager `grid`; `wireReady` supplies its sole full raster invalidate/upload, while ordinary ticks remain band-only.
