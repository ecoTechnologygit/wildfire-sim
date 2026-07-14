# T6 handoff

- `SimulationEngine.spottingEnabled` is independently toggleable; candidate work requires `spottingStatus === 'ready'`.
- `grid.evt` is LF2024 EVT S16 data; `-9999` is unavailable/nodata, never an inferred eligibility class.
- EVT is mandatory and fail-closed for spotting, but its remote readiness must never delay ordinary elevation/fuel/moisture engine readiness.
- Preserve active-front environment sampling in `burning` order and sample each source once; cache exact values before the sorted frozen ember phase.
- Use `rothermelResult(...).byramFirelineIntensityMWPerM`; do not add a second ROS/intensity path.
- Ember RNG derives per seed/tick/source; retain separate local and ember proposal phases plus one sorted commit and local/ember/both attribution.
- `EmberEventRing` is fixed at 4,096 and overwrites oldest; UI inspection allocations occur only in `entries()`.
- The RandomFront 2 mm sphere is a disclosed research proxy, not an operational prediction; retain `RESEARCH-ONLY · SPHERICAL-PROXY` throughout the UI and diagnostics.
