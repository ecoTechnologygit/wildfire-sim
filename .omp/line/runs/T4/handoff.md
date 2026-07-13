# T4 handoff
1. Nelson is pinned to FireLab NFDRS4 commit `c6368b0f317fff33ab5358b95078919fa25d5550`; do not replace it with an equilibrium/time-lag approximation.
2. Independent expected values and the clang++ generation method are in `reference-vectors.json`; tolerance is `1e-9` percent dry mass.
3. gridMET accepts only the validated CDF-1/CF/WGS84/int16/0.1/32767/daily contract and strict 0–40% values.
4. Both sources require the authoritative lower-48 perimeter plus gridMET’s one-cell collar; four-corner sampling never extrapolates or renormalizes nodata.
5. Manifest schema 2 is a runtime-validated reconstruction identity covering target/source geometry, requests, time rules, conditioning, hashes, and lengths.
6. Live installs only after complete burnable coverage, freshness, and one successful IndexedDB manifest+blob transaction; every failure leaves arrays unchanged.
7. Replay is explicit, current-age exempt, zero-fetch, and reconstructs byte-identical arrays from retained bytes after a fresh IndexedDB adapter.
8. Status preserves known failure metadata and shows both times/ages/coverage; legend renders prepared provenance; synthetic moisture is test/calibration-only.
9. Class/grid changes cause one full raster upload; ticks remain dirty-band/front-only, all nonburnables mask, and fire/burned state wins.
