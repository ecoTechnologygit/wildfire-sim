# T8 handoff

- `published` and `preparing` generations in `src/state/store.ts` are intentionally distinct; use `waitForGeneration()` only as a deterministic test seam, not UI control flow.
- `getEngine()` returns the published engine while a replacement is private, preserving render context.
- Every state-advancing store action guards `interactive()`; configuration edits build a replacement rather than mutating a published engine.
- Complete offline profiles live in `src/engine/data/completeProfile.ts`; all six required artifacts are hash- and exact-configuration-validated before installation.
- Moisture snapshots are not runnable profiles. Do not reintroduce a path that combines one with live/synthetic input layers.
- LANDFIRE live failure is fail-closed. Recovery is explicit: live retry, exact captured-profile retry, or cancel.
- Focused verification: `storeReadiness`, `completeProfile`, and `SimulationPanel` tests plus `npm run build`.