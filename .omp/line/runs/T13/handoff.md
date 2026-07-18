# T13 — Detections mode: handoff (post-rework #1)

- `enterEnsembleMode()`/`enterDetectionsMode()` each unconditionally call the
  sibling's `exit*Mode()` first — a fourth dedicated mode MUST do the same for
  every existing sibling, or a future mode reintroduces the same stale-state
  defect this rework fixed.
- `detectionUnburnableMarkers` (SimStore) is populated only by
  `confirmDetections()` and cleared by `enterDetectionsMode`/
  `exitDetectionsMode`/`importDetectionsCsv`. It deliberately outlives the
  `mode → 'live'` transition that `confirmDetections()` performs — `MapView`
  renders the marker layer when `mode === 'detections' OR
  detectionUnburnableMarkers.length > 0`. Don't "simplify" that condition to
  `mode === 'detections'` only; that would silently drop the post-confirm map
  callout again.
- `DetectionUnburnableMarker` (exported from `firmsDetections.ts`) is the one
  shared shape for `{ lat, lng }` unburnable-exclusion positions — reuse it,
  don't reintroduce an inline anonymous type.
- SimulationPanel is the only rail panel with mode-invalidating controls
  (`rerollSeed`/`captureViewArea`); it's also the only one carrying the
  Ensemble/Detections read-only notes. A future dedicated mode with its own
  invalidating rail control needs the same panel-note treatment; a mode
  without one doesn't.
- Everything from the original T13 handoff (AppMode union, `firmsDetections.ts`
  as the pure engine-side seam, `resolveDetectionConfirm` aliasing, unwired
  snapshot export/import UI, unvirtualized candidate list) still applies
  unchanged.
