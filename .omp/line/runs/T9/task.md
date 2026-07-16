# T9 — Record complete input provenance and freshness in a run manifest

status: queued · rework: 0 · created: 2026-07-16T00:54:21.110Z

## Spec

## Goal
Create an immutable, exportable run manifest that records the exact input snapshot and all state-affecting configuration used by a published simulation generation, exposes freshness/provenance in the UI, and supports deterministic offline import from a portable self-contained ZIP bundle.

## User value
Operators can inspect what data a run used, distinguish verified live data from captured fallback/replay inputs, export a portable record, and reproduce a run on another browser or machine without silently fetching newer network data.

## Acceptance criteria
- Define a versioned immutable run-manifest schema for each published generation: grid geometry/CRS, seed, input-profile identity, provider IDs/versions, request/retrieval/valid timestamps, source URLs, content hashes, coverage/resolution/nodata statistics, source modes/fallback decisions, environment/weather timeline, factor/tuning settings, and engine/model version.
- Providers return structured immutable provenance alongside prepared layer data; provenance must be complete before a generation is published.
- A published run is input-immutable. Changing any state-affecting environment value/mode, factor enablement/weight, tuning, seed, grid, source policy, or provider configuration creates a new private generation and a new manifest; display-only controls do not.
- Render concise current-run provenance/freshness and a detailed inspectable manifest view in the UI, including provider state, valid/retrieval/capture times, source mode, coverage, fallback/replay status, and artifact identity.
- Export one portable self-contained ZIP archive with canonical `manifest.json`, hash-verified normalized prepared arrays/profile inputs for exact offline replay, and hash-verified raw source responses/artifacts for audit and later reprocessing. Manifest entries identify artifact role, path, SHA-256, byte length, content type, and source relationship.
- Import validates ZIP layout before extraction; rejects duplicate entries, unsafe paths, unsupported compression/size limits, schema mismatch, missing/extra required entries, artifact hash/length mismatch, invalid geometry/configuration, and incomplete provider coverage. It constructs a private generation solely from imported normalized artifacts and must never fetch network data, rerun live providers, or select a fallback.
- A valid imported bundle remains runnable indefinitely as an explicitly historical replay. Import enforces integrity and the source-time/freshness policy recorded at capture, not today’s live-data age limits; UI prominently displays `REPLAY — NOT CURRENT CONDITIONS` plus capture/valid times.
- Invalid, incomplete, capture-policy-incompatible, or tampered imports fail closed and leave the current published run unchanged.
- Add deterministic tests for manifest canonicalization, provider provenance/freshness capture, fallback disclosure, ZIP export/import round trip, raw/normalized artifact relationship, hash corruption, missing/extra/duplicate/unsafe ZIP entries, size limits, imported-network isolation, replay-age disclosure, immutable-generation transitions, and UI inspection.

## Constraints
- Future-task shaping only; do not implement in this idea.
- Do not call metadata-only JSON an importable reproducibility snapshot. A reproducible import includes every raw and normalized required artifact; partial export is an error, not a degraded bundle.
- No implicit refetch, provider fallback, timestamp substitution, or mutable manifest after publication.
- Coordinate with T8’s atomic published-generation and complete captured-profile manifest contract; I9 extends that contract rather than creating a competing manifest. Schedule after T8 lands.
- Coordinate with T7’s offline historical-fixture manifest only through reusable integrity/provenance primitives; do not merge user-run and benchmark semantics.
- Bundle size/storage/export failures are explicit and cannot alter the published run or degrade to partial export.

## Pointers
- `src/engine/data/providers.ts` — provider data/provenance result contract.
- `src/engine/data/landfire.ts`, `src/engine/data/landfireEvt.ts`, `src/engine/data/liveDeadFuelMoisture.ts`, `src/engine/data/usgs3dep.ts` — layer-specific acquisition, coverage, nodata, and freshness data.
- `src/engine/data/moistureStorage.ts` — existing retained-byte/hash and replay manifest pattern.
- `src/state/store.ts` — published generation, state-affecting configuration, and T8 lifecycle integration.
- `src/ui/panels/FactorsPanel.tsx`, `src/ui/panels/SimulationPanel.tsx` — provenance and import/export UI.
- `src/state/__tests__/`, `src/engine/__tests__/`, `src/ui/__tests__/` — behavior contracts.
- `package.json` — ZIP dependency/build constraints if a vetted archive library is required.

## Evidence
- `src/engine/data/providers.ts:3-33`
- `src/engine/data/landfire.ts:131-154`
- `src/state/store.ts:12-43,107-124`
- `src/ui/panels/FactorsPanel.tsx`
- `src/ui/panels/SimulationPanel.tsx`

_Decisions: portable export is a self-contained ZIP with both raw source artifacts and normalized exact-replay inputs. Imported bundles are integrity-validated, network-isolated historical replays. State-affecting changes always create a new manifest-backed generation. I9 extends T8 and must land after it._

_Promoted from idea I9._

## Blast radius (predicted)

- src/engine/data/providers.ts
- src/engine/data/landfire.ts
- src/engine/data/landfireEvt.ts
- src/engine/data/usgs3dep.ts
- src/engine/data/liveDeadFuelMoisture.ts
- src/engine/data/moistureStorage.ts
- src/engine/data/
- src/state/store.ts
- src/ui/panels/FactorsPanel.tsx
- src/ui/panels/SimulationPanel.tsx
- src/ui/
- src/state/__tests__/
- src/engine/__tests__/
- src/ui/__tests__/
- package.json
