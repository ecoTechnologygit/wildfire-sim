# T6 handoff

- `SimulationEngine.spottingEnabled` is independently toggleable; `spottingStatus` must be `ready` before any candidate work runs.
- `grid.evt` is LF2024 EVT S16 data; `-9999` is unavailable/nodata, not an inferred class.
- Eligibility is `DOUGLAS_FIR_EVT_ELIGIBILITY`; preserve the `GROUP-LEVEL ELIGIBILITY` language when changing it.
- Use `rothermelResult(...).byramFirelineIntensityMWPerM`; do not add a second ROS/intensity path.
- Ember RNG derives per seed/tick/source; keep it separate from local and all future random streams.
- Proposal arrays are committed after both phases; retain local/ember/both attribution semantics and no same-tick cascade.
- `EmberEventRing` is fixed at 4,096 and overwrites oldest; UI inspection allocations occur only in `entries()`.
- The RandomFront 2 mm sphere is a disclosed research proxy, not an operational prediction; preserve `RESEARCH-ONLY · SPHERICAL-PROXY` in diagnostics, controls, legend, and status text.
