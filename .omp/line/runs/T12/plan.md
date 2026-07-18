# T12 plan

## Approach
1. Engine identity split: add optional `GridConfig.simSeed`, thread through `SimGrid` and all four
   engine.ts RNG derivation sites (sequential local stream ctor/reset, addressed local-when-spotting,
   ember counter-based stream). Additive — omitted `simSeed` reproduces today's stream bit-for-bit.
2. New `src/engine/ensemble/` module: types, seed schedule (dedicated stream, distinct from ember's),
   horizon (ceil computation + setup-time weather-coverage gate), snapshot providers (sync, no-network),
   member runner (pure, worker- and standalone-callable), aggregation (integer counts + nearest-rank
   quantiles, order-independent by construction), manifest (strict schema mirroring RunManifest style).
3. `src/engine/workers/ensembleWorker.ts` mirroring `windFieldWorker.ts`'s pure-handler + worker-pool
   pattern, with real cancellation via AbortSignal + worker.terminate().
4. Store: additive `mode`/`ensemble*` slice in `store.ts` — scenario capture, run orchestration, cancel,
   manifest export/replay-import, generation-swap invalidation. Zero changes to existing live actions.
5. UI: StatusBar Live|Ensemble toggle, new EnsembleBar (pickers/Run/Cancel/progress/layer switch/Exit)
   replacing PlaybackBar's slot, MapView scenario markers (GeoJSON) + aggregate raster (MapLibre canvas
   source, full-repaint), Legend active-layer description, SimulationPanel read-only banner, App.tsx
   hotkey suspension.

## Test plan
- Engine: seed identity split, exact member replay, scheduling invariance, probability semantics +
  aggregation boundaries, horizon determinism/validation, manifest round-trip + replay verification,
  store-level integration (mode toggle, marker gating, run/cancel, generation-swap invalidation).
- UI: pure raster compositor + marker geometry, StatusBar toggle, EnsembleBar chrome, Legend ensemble
  branch — all via existing `renderToStaticMarkup` + mocked-store convention (no jsdom in this repo).
- Full existing suite (313 pre-existing tests) run after every engine-layer change to catch regressions.
