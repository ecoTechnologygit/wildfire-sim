# T6 spotting review-rework handoff

- EVT remains non-blocking for ordinary local readiness, but failure leaves spotting unavailable and never installs eligibility.
- Disabled/unavailable spotting deliberately uses the historical sequential `this.rng`; ready spotting uses only its separate source-addressed ember stream.
- `FactorRegistry.combinedLanding` is the sole nonlocal gate seam; never pass a fake neighbor `DirEntry` to local `SpreadFactor.influence`.
- `EmberEventRing.push` accepts typed numeric reason, calibration, and Albini-model codes and must remain allocation-free; call `entries()` only for inspection/UI.
- `grid.localSourceCell` plus `emberSourceCell` preserves both contributors when attribution is `both`.
- The sole FBFM40-to-Albini selection seam is `approximateAlbiniSurfaceFuelModelForFbfm40`: it is a research-only approximation, never a direct cited crosswalk or operational spotting prediction; retain its exact disclosure in events, source details, legend, and status UI.
- Focused disclosure evidence: `npx vitest run src/engine/__tests__/spotting.test.ts src/engine/__tests__/spottingEngine.test.ts src/ui/__tests__/SimulationPanel.test.ts src/ui/__tests__/Legend.test.ts src/ui/__tests__/StatusBar.test.ts`; `npm run build`.
