# T13 — Detections mode: plan

## Approach
Follow the T12 Ensemble mode pattern exactly (per conventions.md): a dedicated
`AppMode` value, StatusBar toggle, PlaybackBar-slot bar, suspended global
hotkeys, generation-scoped module state that self-invalidates on a published
generation swap.

## Files to touch
- NEW `src/engine/data/firmsDetections.ts` — CSV parse/validate (never throws
  mid-file except on header mismatch), candidate filtering (cutoff → confidence
  → bounds), confirm (unburnable exclusion + center-cell dedupe), footprint
  ellipse geometry (display-only), DetectionSnapshot parse/canonicalize/build
  (mirrors `ensemble/manifest.ts`'s exactKeys + sha256-id conventions).
- `src/engine/data/sources.ts` — FIRMS entry: 'planned' → 'wired', keyless
  file-import wording, no "map key" language.
- `src/state/store.ts` — `AppMode` gains `'detections'`; new state slice +
  actions (`enterDetectionsMode`, `exitDetectionsMode`, `importDetectionsCsv`,
  `setDetectionCutoffMs`, `setDetectionIncludeLowConfidence`,
  `toggleDetectionCandidate`, `confirmDetections`, `exportDetectionSnapshot`,
  `importDetectionSnapshot`); generation-swap invalidation hook in `watch()`.
- `src/App.tsx` — mode-aware chrome + hotkey suspension (`mode !== 'live'`).
- `src/ui/StatusBar.tsx` — DETECTIONS toggle button beside ENSEMBLE.
- NEW `src/ui/DetectionsBar.tsx` — file-import, cutoff/confidence controls,
  candidate list with per-row accept/reject, confirm/exit, error surface.
- NEW `src/ui/detectionsLayer.ts` — MapLibre candidate markers + footprint
  ellipses + unburnable markers (mirrors `ensembleLayer.ts`).
- `src/ui/MapView.tsx` — wire `syncDetections()`, candidate-marker click
  toggle, suppress live ignite clicks while in Detections mode.
- `src/ui/Legend.tsx` — candidate/excluded marker legend row.
- Tests: `firmsDetections.test.ts` (pure pipeline), `storeDetections.test.ts`
  (store wiring, mirrors `storeEnsemble.test.ts`), `DetectionsBar.test.ts`
  (UI inspection flow), `StatusBar.test.ts`/`Legend.test.ts` extended.

## Test plan
- Unit: CSV header/row validation (malformed never throws), cutoff boundary
  (inclusive), confidence toggle, OOB exclusion, unburnable exclusion +
  dedupe, exact-records audit, footprint ellipse sanity, DetectionSnapshot
  round-trip + generation-mismatch rejection.
- Store integration: mode toggle, import → filter → candidates, reject flow,
  confirm → tick-0 ignitions + resetFires, unburnable exclusion at confirm,
  generation-swap invalidation, snapshot export/replay determinism, mismatched
  generation rejection.
- UI: DetectionsBar renders import/filters/candidates/confirm/exit and
  surfaces errors; StatusBar/Legend mode chrome.
