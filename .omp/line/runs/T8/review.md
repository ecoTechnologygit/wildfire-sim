## REJECT @ dd986d4a — 2026-07-16T01:14:16.185Z

Reject despite green build/tests. Must fix: 1) Await `engine.spottingReady` with `engine.ready` before private generation manifest/hash/publication; delayed EVT success/rejection must not mutate published grid. 2) Stop in-place published `setEnvField`/`fetchLiveWeather` updates; weather selection must be private manifest-backed replacement input or be rejected. 3) RunManifest needs structured input identities/modes/source valid times plus profile identity/offline selection; UI must disclose every captured source valid time. 4) Add behavioral coverage for delayed EVT success/rejection, offline fallback completion, initial-load failure, retries, capture success/failure, profile mismatch/integrity through store, and completion-order equivalence.

## REJECT @ ff60fd77 — 2026-07-16T02:21:59.887Z

Reject at ff60fd77 despite green build/191 tests. Prior atomic EVT/weather/structured-manifest fixes are resolved, but offline fallback is functionally impossible: `expectedProfileConfiguration` derives `minutesPerTick = cellSizeM/30` while engine/profile capture uses `cellSizeM/REFERENCE_CELL_M` (62.5), so exact matches always reject. Fix that derivation. Add store-level successful save→failed live replacement→retryOfflineFallback publication with captured identities/byte-equal grid and mismatch retention; initial-load failure with no runnable engine plus retry-live recovery; and explicit capture success with persisted profile identities/validTimes/hashes and unchanged published generation.

## REJECT @ a043a2c2 — 2026-07-16T02:35:11.436Z

Reject at a043a2c2 despite green build/193 tests. Canonical fallback matching and store recovery now work, but two explicit contracts remain broken: 1) superseding a generation changes only store metadata; the retained engine remains `ready`, so direct `getEngine().ignite/step/resetFires` can mutate the visual-context run during replacement. Add engine-visible runnable/publication lifecycle guards and direct engine-action tests. 2) offline replay replaces the selected profile’s captured weather/moisture identities and valid-time timelines with generic/empty status-derived entries. Carry verified `CompleteProfileManifest.inputs` into the private generation and publish exact source IDs/times in captured/replay mode with selectedProfileId; assert exact preservation alongside byte-identical artifacts.

## APPROVE @ 6c06f8aa — 2026-07-16T02:53:05.107Z

Approve at 6c06f8aa. `SimulationEngine.runnable` guards all public mutators for private/superseded/failed/disposed generations; provider preparation remains private; cancellation is tied to exact retained generation; successful replacement disposes predecessor permanently. Offline fallback carries verified profile inputs and preserves canonical source IDs plus exact weather/moisture validTimesMs in captured mode with selectedProfileId. Production fake-IndexedDB coverage proves six byte-identical artifacts, hashes, provenance/timelines, mismatch retention, and explicit fallback publication. Exact-head gates: build passed; 25 files/193 tests passed.

## APPROVE @ 6c06f8aa — 2026-07-16T02:56:34.219Z

Approval remains valid for unchanged exact head 6c06f8aa and unchanged pending diff. Fresh reviewer already approved this commit; after the user restored unrelated main-worktree files, forced fast gates re-ran and passed build plus all 193 tests at the same head. Engine runnable guards, captured source identities/timelines, and all atomic-publication contracts remain as reviewed.

