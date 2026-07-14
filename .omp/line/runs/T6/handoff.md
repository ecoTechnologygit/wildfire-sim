# T6 spotting review-rework handoff

- EVT remains non-blocking for ordinary local readiness, but failure leaves spotting unavailable and never installs eligibility.
- Disabled/unavailable spotting deliberately uses the historical sequential `this.rng`; ready spotting uses only its separate source-addressed ember stream.
- `FactorRegistry.combinedLanding` is the sole nonlocal gate seam; never pass a fake neighbor `DirEntry` to local `SpreadFactor.influence`.
- `EmberEventRing.push` accepts typed numeric reason/provenance codes and must remain allocation-free; call `entries()` only for inspection/UI.
- `grid.localSourceCell` plus `emberSourceCell` preserves both contributors when attribution is `both`.
- Albini accepts only explicit Table-4 no-timber models and 5–30 m/s wind; do not approximate FBFM40 timber classes.
- EVT native-request/decode, physics vectors, legacy local replay, landing gate, and panel evidence: `npx vitest run src/engine/__tests__/spotting.test.ts src/engine/__tests__/spottingEngine.test.ts src/engine/__tests__/landfireEvt.test.ts src/ui/__tests__/SimulationPanel.test.ts`.
