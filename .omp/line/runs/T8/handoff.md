# T8 handoff
- Store-built engines receive a private publication controller; `engine.runnable` requires ready + published + intact.
- Guard every new public simulation mutation with `runnable`; provider preparation and manifest hashing must remain possible while private.
- Replacement marks the retained engine superseded before constructing the private generation; successful publication permanently disposes the predecessor.
- Cancellation may restore only the same `retainedGenerationId` while that engine is intact and superseded.
- Publication MUST await `engine.ready`, `engine.spottingReady`, exact profile verification, and complete artifact hashing.
- Offline providers carry their verified `CompleteProfileManifest.inputs` into the generation; replay preserves IDs/times and changes only mode to `captured`.
- Exact profile tuning MUST derive from exported `REFERENCE_CELL_M`; never weaken full configuration matching.
- `storeOfflineFallback.test.ts` uses real IndexedDB transactions and asserts identity/timeline plus byte-for-byte artifact preservation.
- Moisture-only snapshots remain non-runnable; recovery is fresh live retry, explicit exact-profile retry, or associated cancellation.
