# T1 handoff

- `SimulationEngine.environmentField` is the sole atmospheric input; never add store-to-engine per-tick weather feedback.
- Call `resolveTick` once, then `sampleInto` with caller-owned storage; factor hot paths assume `ctx.env` is source-local and reusable.
- Open-Meteo data stays as hourly coarse arrays plus four resolved coarse arrays; do not materialize a simulation-grid weather raster.
- Forecast hour is derived only from `tick * minutesPerTick`; reset resolves minute 0.
- `engine.env` is reusable representative storage, not the input field; the store snapshots it once for Zustand rendering.
- LIVE fetch failures must leave `environmentField`, `environmentMode`, and displayed `env` untouched.
- Manual edits intentionally freeze the displayed sample plus the edited value into `ConstantEnvironmentField`.
- RH is ambient heuristic input, not dead-fuel moisture; temperature affects displayed convergence risk only.
- Focused coverage is in `openMeteo.test.ts`, `environmentField.test.ts`, and `storeWeather.test.ts`.
