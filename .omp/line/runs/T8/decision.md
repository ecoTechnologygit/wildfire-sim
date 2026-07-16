# T8 decision

T8 separates a private preparation generation from the published engine. Provider callbacks are scoped to the private generation and publication waits for provider settlement plus a complete hash manifest. The previously published engine remains the renderer's source while marked superseded, so it cannot be replaced by a partial raster or mutated by a stale completion.

Recovery deliberately does not reuse a failed/private engine. Live retry constructs a fresh live-only generation. Offline retry constructs a distinct generation from an explicitly saved complete profile and validates all six typed artifacts, hashes, byte lengths, exact geometry/configuration, seed, tuning, factor choices, environment, and spotting selection before installation.

A complete profile owns raw provider-result arrays rather than relying on the older moisture-byte cache. The cache remains inspectable but cannot create a runnable engine. This avoids mixing a retained moisture input with newly fetched or synthetic terrain/fuel/EVT data. LANDFIRE now fails the private live generation rather than writing a synthetic fallback.

The fallback engine replays the captured representative environment rather than falsely claiming a fresh live forecast. Its profile nevertheless retains the original structured weather identity and all source-valid times, making that limitation explicit and durable.

## Rework decision

Publication uses one required barrier over `engine.ready` and `engine.spottingReady`; a delayed or rejected EVT therefore cannot race manifest hashing or replace the visible generation. Weather changes follow the same lifecycle: each manual or Open-Meteo selection is a new private engine input, so no published field is ever replaced in place.

Run and profile manifests retain typed source IDs, source modes, profile selection, artifact digests, and integer valid-time instants. Provider status details remain presentation only. A captured profile faithfully records the live weather identity and valid timeline while offline replay intentionally uses its captured representative environment rather than falsely claiming a new live forecast.

## Review rework #2 decision

Store-side exact-profile expectations now derive `minutesPerTick` from the engine's exported `REFERENCE_CELL_M` constant instead of duplicating an incorrect divisor. Importing the canonical contract keeps profile capture and fallback validation resolution-invariant without weakening exact configuration matching.

Lifecycle verification uses the real IndexedDB complete-profile implementation against `fake-indexeddb`, rather than mocking profile persistence. This proves transaction-backed save/list/load, manifest identity and valid-time retention, hash verification, exact fallback publication, byte-identical grid replay, mismatch retention, and first-generation recovery through the public store actions. Separate isolated store test modules are used because each store is a module-owned singleton and the initial-failure contract must be observed before any publication exists.

## Final bounded rework decision

Each store generation now owns a private publication controller observed by its engine. Standalone engines remain published by default, but store-built engines are non-runnable during preparation, become published only after the complete manifest barrier, become superseded before replacement work starts, and become permanently non-runnable when disposed. The controller is not reachable through `getEngine()`, so retained direct engine references cannot bypass guards on ignition, stepping, fire reset, environment replacement, or spotting selection.

Cancellation is generation-associated: it restores publication only when the pending or failed replacement names the same still-intact superseded generation. It cannot revive a disposed predecessor after successful publication or turn a failed/private generation runnable.

Offline providers now report the exact verified captured manifest used to install their bytes. Replay publication copies every original source ID and valid-time array, changes only each input mode to `captured`, and retains the explicit selected profile ID. This rejects malformed canonical source identities centrally and avoids synthesizing a generic captured-weather ID or dropping moisture/weather timelines.
