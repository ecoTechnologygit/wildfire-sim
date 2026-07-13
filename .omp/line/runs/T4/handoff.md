# T4 handoff

- Production moisture is `liveDeadFuelMoisture`; synthetic moisture remains test/calibration-only.
- Fuel must settle before moisture because coverage excludes only authoritative nonburnable cells.
- Source replay identity is the v1 manifest plus exact SHA-256-addressed gridMET/NBM bytes, never a mutable URL or fetch time.
- Replay must stay network-free and geometry/request/Nelson-version strict; all failures surface `SNAPSHOT UNAVAILABLE`.
- Source grids are south-first internally; sampling is edge-inclusive four-corner bilinear with no clamp/fill/renormalization.
- Prepared arrays are percent dry mass: 1h 0–85, 10h 0–60, direct gridMET 100h 0–40.
- Moisture class/snapshot changes use `invalidate`; ordinary fire ticks retain incremental painting.
- `reference-vectors.json` records the independent equilibrium values and CDF-1 fixture provenance.
