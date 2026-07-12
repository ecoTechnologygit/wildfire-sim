# T1 handoff

- `SimulationEngine` is field-only: construct MANUAL weather with `ConstantEnvironmentField` and replace it via `setEnvironmentField`.
- The regional regression fixes simultaneous humid-west versus dry/windy-east ignition outcomes using production wind and ambient-RH factors.
- The fixed MANUAL oracle is twelve steps with shipped factors: exact stats plus state hash `99d05378`.
- StatusBar renders store `weatherSampleLabel` directly beside `CONVERGENCE RISK`.
- UI coverage server-renders and checks both `ACTIVE-FRONT MAX` and `GRID CENTER` provenance.
- Preserve engine-owned one-sample/one-wind-preparation per burning source and active-front selection in that pass.
- Focused evidence: 39 tests in five T1 suites passed; `tsc --noEmit` passed.
