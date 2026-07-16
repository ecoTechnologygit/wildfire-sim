# T8 handoff

- `published` and `preparing` in `src/state/store.ts` are distinct; `getEngine()` remains the published renderer while preparation is private.
- Publication MUST await both `engine.ready` and `engine.spottingReady` before manifest construction. `waitForGeneration()` is a deterministic test seam only.
- Exact profile tuning MUST use the engine-exported `REFERENCE_CELL_M`; capture and fallback configuration must not derive tick duration independently.
- Manual and Open-Meteo weather are immutable `GenerationSpec.weather` inputs; never mutate a published engine's environment field.
- `RunManifest.inputs` and `CompleteProfileManifest.inputs` hold stable source IDs, modes, and integer valid times; status detail text is not provenance.
- Complete profiles validate six artifacts, hashes, exact configuration, and structured input metadata before atomic installation.
- `storeOfflineFallback.test.ts` exercises real profile transactions with `fake-indexeddb`; `storeInitialRecovery.test.ts` owns the no-publication failure lifecycle.
- Moisture snapshots remain non-runnable; recovery is fresh live retry, explicit exact-profile retry, or cancel.
