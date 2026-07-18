# T12 handoff

- `GridConfig.simSeed` is new and optional — any future engine RNG path MUST key off `grid.simSeed`,
  never `grid.seed` directly, or it will silently break ensemble member identity separation.
- `src/engine/ensemble/*` and `src/engine/workers/ensembleWorker.ts` are new, self-contained modules —
  safe to extend (e.g. a burned-area-vs-time envelope chart) without touching engine.ts again, as long as
  new member outputs stay within the Uint16 compact-tick memory model (`MAX_HORIZON_TICKS`).
  `runManifest.ts` / `completeProfile.ts` / `runBundle.ts` / `data/synthetic.ts` remain byte-untouched.
- Store's `mode`/`ensemble*` slice is additive; `invalidateEnsembleOnGenerationSwap` is the single seam
  that keeps Ensemble mode honest against a live generation swap — touch it if you add another way a
  generation can change underneath a running/composed scenario.
- `EnsembleRasterOverlay` (ensembleLayer.ts) uses a MapLibre `canvas` source (full-repaint on Run
  completion/layer switch only) — do not port FireRasterLayer's per-tick incremental WebGL approach here
  without a concrete performance need; it would be substantial added complexity for no benefit at this
  update cadence.
- T13/T14 (queued behind this task) touch the same blast-radius files (store.ts, App.tsx, MapView.tsx,
  StatusBar.tsx, Legend.tsx, engine.ts/grid.ts, __tests__/) — expect merge conflicts on the ensemble
  slice/imports; the additive discipline here should make rebasing straightforward (append, don't
  restructure existing sections).
