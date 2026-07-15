# T6 rebased spotting handoff

- EVT remains non-blocking for ordinary local readiness, but failure leaves spotting unavailable and never installs eligibility.
- Disabled/unavailable spotting deliberately uses the historical sequential `this.rng`; ready spotting uses only its separate source-addressed ember stream.
- `FactorRegistry.combinedLanding` is the sole nonlocal gate seam; never pass a fake neighbor `DirEntry` to local `SpreadFactor.influence`.
- `EmberEventRing.push` accepts typed numeric reason, calibration, and Albini-model codes and must remain allocation-free; call `entries()` only for inspection/UI.
- `grid.localSourceCell` plus `emberSourceCell` preserves both contributors when attribution is `both`.
- The sole FBFM40-to-Albini selection seam is `approximateAlbiniSurfaceFuelModelForFbfm40`: it is a research-only approximation, never a direct cited crosswalk or operational spotting prediction; retain its exact disclosure in events, source details, legend, and status UI.
- `rothermelSpreadRateMPerMin` is the object-free local hot path; use `rothermelResult` only once per eligible spotting source when typed Byram intensity is needed.
- Rebase retained main’s verified/degraded live-moisture policy, replay metadata, and request cancellation together with T6 spotting state/UI/disclosures; focused state/UI/provider tests (33 passed) and `npm run build` passed.
