# T5 handoff

- `rothermel.ts` is the only fuel/moisture/wind/slope ROS implementation.
- Grid/provider moisture is percent dry mass in separate 1h/10h/100h arrays; preparation validates every class at every cell.
- `engine.test.ts` independently verifies all three arrays through target-cell `SimulationEngine.step` outcomes and class-specific invalid-input diagnostics.
- T4 should replace `defaultDeadFuelMoisture`, not add a parallel field or ambient-RH heuristic.
- Live herbaceous/woody moisture remains fixed at 90% until a separate live-fuel contract is approved.
- Environment wind is 10 m SI; Rothermel precomputes fuel-depth wind adjustment to midflame.
- Custom `SpreadFactor`s are non-physical probability gates after Rothermel, never physics replacements.
- Reference provenance and raw vectors are in `.omp/line/runs/T5/reference-vectors.{py,json}`.
