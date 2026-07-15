# T6 final gate-repair decision

## Decision
Give every `SimulationEngine` generation ownership of its providers and invoke optional provider `dispose()` hooks whenever the store replaces an engine. The LF2024 EVT provider now owns an `AbortController`, clears its request timeout when the fetch settles, and aborts the request on disposal. The existing live dead-fuel-moisture provider now similarly sends one signal to both source requests and aborts them on disposal.

`storeReadiness.test.ts` now resets the singleton module boundary before each case and uses mocked, synchronous EVT coverage. It disposes the preceding singleton before resetting, so a store test with different provider mocks cannot retain a live external request. Its fixture uses a small bounded view because this test verifies generation/readiness transitions rather than default-grid throughput.

## Tradeoffs
Cancellation turns a discarded generation's provider result into a rejection; the engine's already-registered, generation-scoped readiness handler absorbs it as stale, so it cannot mutate the current store. Reworking readiness to await EVT was rejected because EVT must fail closed only for spotting while preserving local-spread readiness. Increasing test timeouts or leaving detached requests was rejected because both hide the lifecycle defect.

## Approved FBFM40-to-Albini disclosure rework
The human approved retaining the existing FBFM40 class selection only as a research-only approximation. `approximateAlbiniSurfaceFuelModelForFbfm40` is now the sole mapping seam and its exported policy disclosure states that Albini (1983) and Scott & Burgan (2005) publish no direct crosswalk and that it is not an operational spotting prediction.

The engine records the selected Albini model as a typed event-ring code and exposes the exact approximation disclosure with each decoded event. Store-backed selected-source details, the spotting legend, and the status bar show that disclosure alongside the unchanged `GROUP-LEVEL ELIGIBILITY` and `RESEARCH-ONLY · SPHERICAL-PROXY` qualifiers. The public-source catalog names the mapping as an approximation rather than presenting it as cited source data.

Keeping the existing class policy avoids silently changing already-approved deterministic spotting behavior. Rejecting every approximate class would contradict the human-approved rework; presenting the selection as a direct crosswalk or operational prediction was rejected because neither source supports that claim.

Focused evidence: `npx vitest run src/engine/__tests__/spotting.test.ts src/engine/__tests__/spottingEngine.test.ts src/ui/__tests__/SimulationPanel.test.ts src/ui/__tests__/Legend.test.ts src/ui/__tests__/StatusBar.test.ts` — 5 files, 22 tests passed. `npm run build` (`tsc --noEmit && vite build`) passed.

## Final reviewer rework
`rothermelSpreadRateMPerMin` now owns the scalar directional ROS calculation and returns a number on every path, so the per-viable-neighbor local loop cannot construct `RothermelResult`. `rothermelResult` remains the once-per-source spotting API: it reuses scalar ROS and computes Byram's consumed-fuel heat term without an intermediate allocation before constructing its sole typed result.

Keeping a scalar core plus a small Byram heat helper avoids a heap-bearing tuple/out-parameter abstraction in the local hot path. Duplicating the full directional calculation in separate local and spotting functions was rejected because it risks physical drift; changing local behavior to cache or precompute object results was rejected because it would violate disabled/unavailable compatibility.

The focused deterministic suite now pins RandomFront numeric μ/σ vectors; decoded EVT GeoTIFF georeferencing, S16, and nodata rejection; zero-wind/no-ember; hard grid bounds; unreceptive target-state rejection; same-tick `both` attribution with both source rasters and event evidence; exact seed replay; and source/neighbor traversal reordering. The existing explicit `FBFM40→ALBINI APPROXIMATION · NOT AN OPERATIONAL SPOTTING PREDICTION`, `GROUP-LEVEL ELIGIBILITY`, and `RESEARCH-ONLY · SPHERICAL-PROXY` disclosures remain unchanged.

Final evidence: `npx vitest run src/engine/__tests__/spotting.test.ts src/engine/__tests__/spottingEngine.test.ts src/engine/__tests__/landfireEvt.test.ts` — 3 files, 24 tests passed. `npm run build` (`tsc --noEmit && vite build`) passed.
