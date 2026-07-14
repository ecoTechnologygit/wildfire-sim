# T6 final gate-repair decision

## Decision
Give every `SimulationEngine` generation ownership of its providers and invoke optional provider `dispose()` hooks whenever the store replaces an engine. The LF2024 EVT provider now owns an `AbortController`, clears its request timeout when the fetch settles, and aborts the request on disposal. The existing live dead-fuel-moisture provider now similarly sends one signal to both source requests and aborts them on disposal.

`storeReadiness.test.ts` now resets the singleton module boundary before each case and uses mocked, synchronous EVT coverage. It disposes the preceding singleton before resetting, so a store test with different provider mocks cannot retain a live external request. Its fixture uses a small bounded view because this test verifies generation/readiness transitions rather than default-grid throughput.

## Tradeoffs
Cancellation turns a discarded generation's provider result into a rejection; the engine's already-registered, generation-scoped readiness handler absorbs it as stale, so it cannot mutate the current store. Reworking readiness to await EVT was rejected because EVT must fail closed only for spotting while preserving local-spread readiness. Increasing test timeouts or leaving detached requests was rejected because both hide the lifecycle defect.
