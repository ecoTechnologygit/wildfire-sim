# T1 handoff

- `SimulationEngine` requires `environmentField`; MANUAL callers must pass `ConstantEnvironmentField`.
- Open-Meteo activation requires 168 consecutive hourly timestamps and ordered coordinates within 0.001° of every lattice slot.
- A manual environment edit increments `weatherToken`, so older LIVE fetches cannot win afterward.
- Use `engine.representativeSample` for readout labels; burning count alone does not establish sample provenance.
- Wind/moisture `FactorView.sourceMode` follows `environmentMode`; their source names remain Open-Meteo-capable.
- `InfluenceContext.windTowardE/N` is prepared once per burning source; never restore trig work inside `windFactor.influence`.
- Field sampling, vector preparation, and active-front scalar risk selection remain one pass with caller-owned storage.
- Focused evidence: 37 tests in four T1 suites passed; `tsc --noEmit` passed.
