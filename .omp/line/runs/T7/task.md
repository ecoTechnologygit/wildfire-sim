# T7 — Establish historical-fire replay scoring and a ratcheting accuracy gate

status: rework · rework: 0 · created: 2026-07-16T00:20:05.205Z

## Spec

## Goal
Establish a deterministic, offline-reproducible historical-fire replay harness that runs the ordinary surface-fire engine from pinned inputs, compares prediction and observation on one common raster, supports a separate historical calibration case, and prevents held-out accuracy from regressing below committed independent metric bounds.

## User value
Engine changes can be evaluated against evidence-backed historical benchmarks rather than only synthetic spread scenarios. The result is reproducible locally and in CI, separates calibration from evaluation, and makes held-out score regressions visible before merge.

## Acceptance criteria
- Define a versioned replay-fixture manifest for each case: role (`training` or `held-out`), stable EGP incident identifier, incident name, ignition/time window, simulation tick cadence, grid geometry/CRS, terrain/fuel/moisture/weather inputs, ordered observed progression geometries with timestamps, source URLs/licenses, and integrity hashes.
- Select and pin two small, legally redistributable, distinct Northern California Douglas-fir-forest incidents from Wildland Fire EGP progression data: one `training` fixture and one `held-out` fixture. Selection evidence must prove stable IDs, downloadable/recordable geometry, explicit license/provenance, a recorded ignition/time window, at least two progression timestamps, and compact committed fixture size.
- Run the ordinary `SimulationEngine` headlessly from each pinned manifest; do not add or substitute a separate fire-propagation model for validation.
- Rasterize predicted and observed burned extent onto the manifest’s common grid at every observed timestamp. Score IoU per timestamp and report its macro-average; enforce both macro and per-timestamp held-out floors.
- Derive raster boundaries from burned/non-burned transitions. Compute symmetric mean perimeter distance in metres as the mean of predicted-to-observed and observed-to-predicted nearest boundary-cell distances. Report macro-average and enforce macro and per-timestamp held-out ceilings.
- For cells first observed burned between consecutive snapshots, score predicted arrival with mean interval exceedance: zero inside `[last known unburned, first known burned]`, otherwise minutes to the nearest bound; a non-arrival is penalized through the replay horizon. Report within-interval fraction. Cells already burned in the first observed snapshot have no observable arrival interval and are excluded from arrival scoring.
- Add deterministic fixtures/tests for rasterization, IoU, symmetric perimeter distance, interval-arrival scoring, no-arrival handling, timestamp ordering, manifest hash/provenance validation, training/held-out separation, and ratchet failure paths.
- Add `npm run validate` to run offline from committed fixture inputs and emit a stable machine-readable report plus a concise human-readable summary. It fails if any held-out aggregate or per-timestamp metric violates its independent bound; no weighted composite can compensate for another metric.
- Store committed held-out baseline/tolerance values beside the fixture manifest. Baseline changes require an explicit reviewed ratchet update containing fixture hashes and old/new held-out scores; it may only tighten bounds by raising score floors or lowering error ceilings, never relax them.
- Training-case output must not update or contribute to the held-out baseline/ratchet. V1 reports a narrow Northern California Douglas-fir-forest benchmark and makes no general-CONUS accuracy claim.

## Constraints
- Future-task shaping only; do not implement in this idea.
- No network-dependent validation run, mutable source data, synthetic substitute perimeter, hidden metric/baseline update, or final-only MTBS/NIFC geometry substituted for time-resolved progression truth.
- Preserve exact raw/reduced source artifacts or legally redistributable derived artifacts required for offline replay; record their source URL, acquisition metadata, license, transformation, and SHA-256.
- Use deterministic grid alignment, rasterization, ordering, and reporting; validation results must not depend on render timing, provider availability, or network order.
- Selection must be conservative: if no EGP case meets the evidence/license/size criteria, fail fixture preparation rather than silently downgrading to final-only data.

## Pointers
- `src/engine/engine.ts`, `src/engine/grid.ts`, `src/engine/types.ts` — ordinary headless engine and common-grid contracts to reuse.
- `src/engine/data/` — current pinned input/provenance and replay-storage patterns.
- `src/engine/__tests__/engine.test.ts` — current synthetic engine coverage; add validation-specific contracts alongside established engine tests.
- `src/engine/__fixtures__/historical/` — proposed versioned replay manifests, pinned inputs, observed progressions, baselines, and reports.
- `src/engine/validation/` — proposed pure replay, rasterization, metric, manifest, and reporting modules.
- `src/engine/__tests__/validation/` — proposed deterministic validation tests.
- `package.json` — future `validate` script.
- Wildland Fire EGP data portal: `https://egp.wildfire.gov/egp/data/`.

## Evidence
- `src/engine/__tests__/engine.test.ts:329-446`
- `package.json`
- `https://egp.wildfire.gov/egp/data/`

_Decisions: v1 uses evidence-selected, distinct Northern California Douglas-fir EGP training and held-out incidents. Arrival truth is interval-censored; mean interval exceedance with replay-horizon penalty is the arrival error, and first-snapshot-burned cells are excluded. IoU and symmetric mean perimeter distance are macro-averaged and per-timestamp guarded. Every held-out metric has an independent ratchet bound. Baselines may only be tightened through an explicit reviewed update with old/new scores and fixture hashes._

_Promoted from idea I6._

## Human answer (2026-07-16T00:39:06.855Z)

what options are here

## Human answer (2026-07-16T00:59:39.000Z)

cant you do this

## Human answer (2026-07-17T05:00:47.120Z)

can you find alternatives that work as great

## Human answer (2026-07-17T06:20:58.435Z)

Procedural reset by orchestrator: content at rebased head 7e7628ee is patch-id-identical to the approved 6eed7314 (02f40b22b3d33cf6226953dce2cfca1b395344c9); gates green at 7e7628ee. Re-pin the approval and land.

## Blast radius (predicted)

- src/engine/engine.ts
- src/engine/grid.ts
- src/engine/types.ts
- src/engine/data/
- src/engine/validation/
- src/engine/__fixtures__/historical/
- src/engine/__tests__/engine.test.ts
- src/engine/__tests__/validation/
- package.json
