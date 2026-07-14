# T6 final gate-repair decision

## Decision
Give every `SimulationEngine` generation ownership of its providers and invoke optional provider `dispose()` hooks whenever the store replaces an engine. The LF2024 EVT provider now owns an `AbortController`, clears its request timeout when the fetch settles, and aborts the request on disposal. The existing live dead-fuel-moisture provider now similarly sends one signal to both source requests and aborts them on disposal.

`storeReadiness.test.ts` now resets the singleton module boundary before each case and uses mocked, synchronous EVT coverage. It disposes the preceding singleton before resetting, so a store test with different provider mocks cannot retain a live external request. Its fixture uses a small bounded view because this test verifies generation/readiness transitions rather than default-grid throughput.

## Tradeoffs
Cancellation turns a discarded generation's provider result into a rejection; the engine's already-registered, generation-scoped readiness handler absorbs it as stale, so it cannot mutate the current store. Reworking readiness to await EVT was rejected because EVT must fail closed only for spotting while preserving local-spread readiness. Increasing test timeouts or leaving detached requests was rejected because both hide the lifecycle defect.

## Review rework decisions
`samplePoisson` now uses Knuth below λ=30 and Hörmann PTRS with log-Γ acceptance at and above that boundary, eliminating CDF underflow and the one-million candidate clip while retaining deterministic allocation-free execution. The legacy sequential local RNG is reinstated whenever spotting is disabled or EVT is unavailable; the isolated source-addressed ember stream is used only once spotting is ready.

Nonlocal landing is a sibling `landingInfluence` contract rather than a fabricated neighbor direction. It evaluates only the receptive landing cell, so roads/suppression can gate a landing without modeling overflight as local spread. Event writes store only numeric reason/provenance/EVT codes in typed arrays; human-readable values are decoded only on inspection, and local/ember source rasters retain both contributors.

Albini is constrained to named Table-4 no-timber surface models and its tabulated 5–30 m/s wind domain. FBFM40 timber models are rejected rather than guessed. The selected flat-terrain vectors reproduce Albini's short-grass and chaparral examples. EVT requests now request native 30 m dimensions and reject any response that is not S16, nodata -9999, completely georeferenced, complete, and 30 m in both axes.

Focused evidence: `npx vitest run src/engine/__tests__/spotting.test.ts src/engine/__tests__/spottingEngine.test.ts src/engine/__tests__/landfireEvt.test.ts src/ui/__tests__/SimulationPanel.test.ts` — 4 files, 13 tests passed. `npx tsc --noEmit` also passed.
