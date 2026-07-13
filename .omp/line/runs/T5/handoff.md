# T5 handoff

- `rothermel.ts` is the only fuel/moisture/wind/slope ROS implementation.
- Grid moisture is percent dry mass in three arrays: 1h, 10h, and 100h; there is no generic scalar.
- Providers must fill all three arrays before readiness; engine preparation validates every cell.
- T4 should replace `defaultDeadFuelMoisture`, not add a parallel field or ambient-RH heuristic.
- Live herbaceous/woody moisture is explicitly fixed at 90% until a separate live-fuel contract is approved.
- Environment wind is 10 m SI; Rothermel precomputes a fuel-depth wind adjustment to midflame.
- Custom `SpreadFactor`s are only non-physical probability gates after Rothermel, never physics replacements.
- Reference provenance and raw vectors are in `.omp/line/runs/T5/reference-vectors.{py,json}`.
