# T8 — Freeze simulation inputs before enabling ignition or playback

status: rework · rework: 3 · created: 2026-07-16T00:37:58.736Z

## Spec

## Goal
Atomically publish each simulation generation only after a complete, declared input snapshot is ready, so provider timing, fallback choice, and stale callbacks cannot change the inputs of a visible or started run.

## User value
An operator sees either a complete prior run or a private loading replacement—not a partially populated grid. A published run has one fixed seed, configuration, complete named input profile, and manifest; ignition and playback cannot act on incomplete or superseded inputs.

## Acceptance criteria
- Model generation lifecycle explicitly: `loading`, `ready`, `error`, `superseded`, and an explicit `offline-fallback` input profile.
- Build replacement engines privately. Providers may populate only the private generation; publish/swap it atomically only after all required inputs, selected profile, provenance, and manifest are complete.
- Once published, a generation’s terrain, fuel, moisture, weather, EVT eligibility, and other input fields are immutable for that run. Delayed/stale provider results cannot mutate it.
- On a replacement request, pause and mark the published run superseded; retain it only as non-interactive visual context until the replacement is published or fails. Do not permit ignition, play, step, or other state-advancing actions against either generation while replacement input preparation is pending.
- Store/engine actions—not only disabled UI controls—must reject state-advancing interactions unless a non-superseded published generation is ready. Map click ignition, keyboard/control stepping, play, and timer progression are covered.
- Default every replacement to live-only input acquisition. If it fails, retain the prior published run and show failure provenance plus `retry live`, `retry using offline fallback`, and `cancel` actions. If no prior published run exists, show an error state with retries; there is no runnable engine.
- `retry live` creates a new private live-only generation; `retry using offline fallback` creates a distinct generation from an operator-selected captured complete live snapshot whose bbox, rows, columns, cell size, CRS, and selected configuration exactly match the failed replacement; `cancel` restores the prior run as the only interactive published generation without changing its manifest.
- A captured offline profile contains every mandatory ready-generation input artifact and its manifest/hashes. Capture occurs only after a ready live run and only through an explicit operator `save complete offline profile` action. A capture failure is visible and cannot alter the published run.
- A saved profile is visibly labeled as a replay of its capture time/source valid times, not current conditions. It must never invent or synthesize missing source data.
- Record selected input identities, source modes, capture/profile identity, explicit fallback choice, provenance, and hashes in a run manifest before publication.
- Add delayed-success, delayed-fallback, stale-generation, superseded-run, failed-replacement-retention, initial-load-error, recovery-action, explicit-capture failure/success, captured-profile integrity/compatibility, and interaction-during-load tests proving an identical seed plus selected manifest yields the same state regardless of provider completion order.

## Constraints
- Future-task shaping only; do not implement in this idea.
- Do not make a network failure silently choose synthetic fuel. Any fallback must be an explicit operator policy and recorded in the manifest.
- Preserve provider cancellation/disposal and current stale-callback protections.
- Do not publish a loading/synthetic-first grid as a simulation run.
- A failed replacement must leave the prior published run’s inputs intact; recovery behavior must be explicit.
- A profile missing any mandatory local input or exact requested-configuration match fails preparation; it cannot silently mix live sources or substitute another captured grid.
- A captured profile must disclose source valid times and current age; it is not a current live-data assertion.

## Pointers
- `src/state/store.ts:145-294,328-344,441-445` — current generation construction, readiness state, play/step, and map-ignition guards.
- `src/engine/engine.ts:171-217` — provider readiness sequencing, including fuel prerequisites before moisture/EVT.
- `src/engine/data/landfire.ts:125-154` — synthetic-first fuel provider and live overwrite/fallback behavior.
- `src/engine/data/providers.ts`, `src/engine/data/moistureStorage.ts` — provider and retained-input contracts to reuse/extend for profile manifests.
- `src/ui/MapView.tsx:99-101` — map click delegates to store ignition action.
- `src/ui/panels/SimulationPanel.tsx` and playback controls — lifecycle/error/fallback/capture presentation.
- `src/state/__tests__/`, `src/engine/__tests__/`, `src/ui/__tests__/` — readiness, lifecycle, map, and control contracts.

## Evidence
- `src/engine/engine.ts:171-217`
- `src/engine/data/landfire.ts:125-154`
- `src/state/store.ts:145-294,328-344,441-445`
- `src/ui/MapView.tsx:99-101`

_Decisions: v1 requires atomic publication. Replacements default to live-only; failure preserves the prior run and exposes explicit live retry, captured-profile offline retry, and cancel recovery. Offline fallback replays a complete prior live capture that exactly matches the requested replacement configuration. Complete profiles are stored only through an explicit operator save action._

_Promoted from idea I7._

## Human answer (2026-07-16T02:35:53.331Z)

Authorize one final bounded rework. Fix only engine-level superseded lifecycle guards with direct engine mutation tests, and exact preservation of selected captured source identities plus weather/moisture valid-time timelines in offline fallback manifests. Then gate and fresh-review again.

## Human answer (2026-07-16T02:55:04.912Z)

The user restored the three tracked files. `git status --short` confirms zero staged and zero unstaged tracked changes; remaining entries are untracked assembly-line artifacts.

## Blast radius (predicted)

- src/state/store.ts
- src/engine/engine.ts
- src/engine/data/landfire.ts
- src/engine/data/providers.ts
- src/engine/data/moistureStorage.ts
- src/engine/data/
- src/ui/MapView.tsx
- src/ui/panels/SimulationPanel.tsx
- src/ui/controls/
- src/state/__tests__/
- src/engine/__tests__/
- src/ui/__tests__/
