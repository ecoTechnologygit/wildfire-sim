# T8 handoff

- `published` and `preparing` in `src/state/store.ts` are distinct; `getEngine()` remains the published renderer while preparation is private.
- Publication MUST await both `engine.ready` and `engine.spottingReady` before manifest construction. `waitForGeneration()` is a deterministic test seam only.
- Manual and Open-Meteo weather are immutable `GenerationSpec.weather` inputs; never call `setEnvironmentField` on a published engine.
- `RunManifest.inputs` and `CompleteProfileManifest.inputs` hold stable source IDs, modes, and integer valid times; provider `detail` text is not provenance.
- A fallback records the selected profile ID and replays its captured representative weather value; it does not claim a fresh live forecast.
- Complete profiles validate six raster/moisture/EVT artifacts, hashes, exact configuration, and structured input metadata before installation.
- Moisture snapshots remain non-runnable; live provider failures are fail-closed and recovery is live retry, exact profile retry, or cancel.
- Focused evidence: lifecycle/weather/profile/Open-Meteo/UI Vitest files and `npm run build`.