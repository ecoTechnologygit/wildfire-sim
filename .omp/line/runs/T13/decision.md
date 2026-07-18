# T13 — Detections mode: decisions

## Rework #1 — three must-fix gaps closed

### 1. Mode cross-navigation left the sibling mode's in-flight state dangling
`enterEnsembleMode()` now calls `get().exitDetectionsMode()` first (unconditionally —
idempotent when not in Detections mode); `enterDetectionsMode()` now calls
`get().exitEnsembleMode()` first (same idempotency). This is the same
"sibling's exit function first" pattern `importDetectionSnapshot()` already
used for the Ensemble/Detections conflict, now applied at both mode-entry
points rather than only at the snapshot-replay callsite. `exitEnsembleMode()`
already aborted `ensembleAbort` and reset all ensemble* state; that abort now
reliably fires the instant an operator (or a StatusBar click) enters
Detections mid-run, rather than leaving a background ensemble computation
mutating `ensembleAggregate`/`ensembleStatus` after the UI moved on. Chose
"call sibling's exit first" over "disable cross-navigation" because it fixes
the defect at the actual mutation site (store actions), not just the button —
the store methods are called directly in tests and could be invoked from
anywhere, so gating only the StatusBar `disabled` attribute would have left
programmatic/keyboard-driven entry unprotected.

### 2. SimulationPanel had no Detections-mode read-only note
Added the mirror of the existing Ensemble note (verified only SimulationPanel
has `rerollSeed`/`captureViewArea` controls among the rail panels — the other
three panels, FactorsPanel/CrownDiagnosticsPanel/EnvironmentPanel, have no
Ensemble note either and needed no change). New note surfaces a live pending-
candidate count (`detectionCandidates.length`, mirroring
`ensembleIgnitionCells.length`) and explicitly states the reroll/capture
invalidation risk.

### 3. `excludedUnburnableMarkers` computed then discarded — resolved by WIRING, not deleting
Chose to wire (not remove) because `detectionsLayer.ts`'s
`setDetectionUnburnableMarkers` + its dedicated MapLibre source/layer were
purpose-built for this, and the T13 decision log already states "the
exclusion and its count/markers only materialize when the operator commits"
— markers were always meant to reach the map, not just a text count.
- Added `detectionUnburnableMarkers` to `SimStore`, populated from
  `result.excludedUnburnableMarkers` in `confirmDetections()`.
- `MapView.syncDetections()` now renders the unburnable-marker layer whenever
  either the operator is still in Detections mode OR
  `detectionUnburnableMarkers.length > 0` — since `confirmDetections()`
  switches `mode` back to `'live'` in the same action, gating purely on
  `mode === 'detections'` would have removed the layer in the same tick it
  was populated. This delivers the "brief post-confirm map callout" the
  review suggested: the markers persist on the map after return-to-live until
  the operator re-enters Detections mode or imports a new CSV, at which point
  they're cleared (`enterDetectionsMode`/`exitDetectionsMode`/
  `importDetectionsCsv` all reset `detectionUnburnableMarkers: []`).
- Extracted `DetectionUnburnableMarker` as a named exported type in
  `firmsDetections.ts` (was three separately-written identical inline
  `{ lat, lng }` shapes across `firmsDetections.ts`, `detectionsLayer.ts`,
  `store.ts`) — reused everywhere instead of triplicated anonymous types.

## Alternatives rejected (rework)
- **Disabling ENSEMBLE/DETECTIONS StatusBar buttons based on the sibling's
  status** (e.g. `disabled={... || ensembleStatus === 'running'}`): rejected
  because it only protects the button, not the store action itself, and the
  LIVE button already established the "abort/exit sibling silently, no
  confirmation dialog" UX precedent — matching that is more consistent than
  inventing a new blocked/disabled interaction.
- **Deleting `excludedUnburnableMarkers`/`setDetectionUnburnableMarkers`**:
  rejected per the decision log's explicit "count + markers surfaced" intent
  and because the map-layer plumbing was already fully built and tested at
  the display-primitive level — removing it would be reverting completed,
  correct work rather than fixing an omission.
