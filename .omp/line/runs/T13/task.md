# T13 — Seed ignitions from a keyless live active-fire detection feed

status: rework · rework: 1 · created: 2026-07-18T17:29:06.941Z

## Spec

## Pitch

Ignitions currently come only from map clicks (MapView.tsx:99-101 → store.ts igniteAtLngLat → engine.ignite). The source catalog lists NASA FIRMS as planned but describes a "free map key" (sources.ts:48-55) — conflicting with the de-facto keyless invariant: every wired source is keyless and fetched client-side. Add a Detections mode that imports official keyless FIRMS active-fire CSVs, lets the operator inspect and accept detections, and seeds them as tick-0 ignitions — with the exact records snapshotted for deterministic replay.

## Goal

A dedicated Detections mode (distinct from live playback and from Ensemble mode I12): the operator imports an official FIRMS active-fire CSV (keyless per-region 24h/48h/7d download — verified keyless 2026-07-16; NOT CORS-enabled, hence file-import, never live fetch), filters by cutoff time (inclusive, UTC) and confidence (low excluded by default, toggleable), inspects each candidate on the map with its scan×track footprint ellipse, accepts/rejects individually, and confirms. Accepted detections map center-cell-only through grid.lngLatToCell, dedupe to a cell set, and apply to the live engine as tick-0 ignitions (resetFires → ignite each → exit mode, ready to run). A self-contained, generation-bound DetectionSnapshot JSON (raw CSV + all outcomes) makes the run exactly replayable offline. No credentials anywhere; no network dependency at all. Outside the mode, live behavior is unchanged.

## Decided

- Feed: NASA FIRMS static active-fire CSV (per-region 24h/48h/7d, updated hourly) via FILE-IMPORT. Verified 2026-07-16: HTTP 200 keyless `text/csv`, columns latitude, longitude, bright_ti4, scan, track, acq_date, acq_time, satellite, confidence, version, bright_ti5, frp, daynight; NO access-control-allow-origin header → browser live fetch impossible without a proxy; app is client-only, so file-import is the honest keyless path. FIRMS API/MAP_KEY and Earthdata-login archive explicitly rejected (credentialed).
- WFIGS/NIFC ArcGIS live fetch (keyless + CORS, verified) is NOT v1 — future second source behind the same detection-candidate contract.
- Handoff: accepted detections → deduplicated TICK-0 ignition cell set → live engine (resetFires, ignite each, exit mode). Relative detection timing discarded; cutoff only filters candidates. Staged/timestamped ignitions are an explicit non-goal (mirrors I12). The accepted cell set is a clean artifact Ensemble mode can later consume.
- Mapping policy: CENTER CELL only (grid.lngLatToCell); scan×track footprint ellipse is DISPLAY-ONLY. Dedupe to cell set before ignition. Out-of-bounds excluded up front, count surfaced. Unburnable cells excluded at confirm, count + markers surfaced (never relying on engine.ignite's silent false). Cutoff INCLUSIVE (acq ≤ cutoff, UTC ms).
- Confidence: categorical low/nominal/high; 'low' excluded by default, operator-toggleable; state recorded in snapshot.
- Snapshot: sibling DetectionSnapshot JSON — {raw CSV text + sha256 + byteLength, filter state (cutoffMs, includeLowConfidence), per-row outcome (accepted / rejected / excluded-oob / excluded-unburnable / excluded-low-confidence / excluded-cutoff / malformed+reason), resulting cell set, generation binding: runManifestId + runManifestSha256}. Exportable/importable standalone. RunManifest v1 and runBundle ZIP byte-untouched (I12 precedent). Replay requires the hash-matching generation; cross-generation reuse rejected with a clear error (explicit non-goal).

## Acceptance criteria

- Keyless: no key/token/credential in any code path; import works fully offline from a saved CSV file; sources.ts FIRMS entry updated to 'wired' with accurate keyless file-import wording (no "map key" language).
- CSV validation: official header schema enforced; malformed rows recorded with per-row reasons, never thrown mid-import; a file with zero detections yields an empty-candidate state, not an error.
- Temporal filtering: acq ≤ cutoff included, acq > cutoff excluded; boundary (==) included and tested; comparison in UTC ms derived from acq_date + acq_time.
- Confidence filtering: 'low' excluded by default; toggle includes them; state persisted in snapshot; tested both ways.
- Duplicates: multiple accepted detections mapping to one cell produce exactly one ignition (set semantics tested).
- Out-of-bounds detections excluded with surfaced count, never thrown.
- Unburnable cells excluded at confirm with surfaced count; the engine never receives ignite calls for them.
- Center-cell mapping: exactly one cell per accepted detection; the footprint never ignites additional cells.
- Handoff: confirm resets fires and ignites exactly the deduplicated accepted cell set at tick 0; the engine is left paused in live view ready to run.
- Deterministic replay: importing the snapshot against the matching generation (runManifestSha256 verified) reproduces the identical ignition cell set offline, without re-applying operator decisions; a mismatched generation is rejected with a clear error.
- Operator inspection: every candidate individually rejectable before confirm; snapshot records ALL outcomes including rejected and excluded rows (exact-records audit).
- Live view regression: outside Detections mode, click-to-ignite, hotkeys, RunManifest bytes, and runBundle import/export are unchanged.

## Constraints (grounded in code)

- Keyless invariant is de-facto: all wired sources fetch client-side without credentials (sources.ts:15-47); FIRMS entry (sources.ts:48-55) currently says "free map key" and must be corrected when wired.
- Ignition seam is engine.ignite(row, col) via grid.lngLatToCell (store.ts:820); ignite() returns false for non-Fuel/unburnable cells (engine.ts:363-371) — the policy layer counts/surfaces exclusions instead of relying on silent false.
- NOT the SpreadFactor seam: types.ts:8-12 mentions FIRMS as a future factor; that is a different idea and out of scope.
- File-import precedent: importRunBundle (store.ts:75, archiveStatus flow). Mode precedent: I12 Ensemble mode (StatusBar toggle, PlaybackBar-slot bar, suspended live hotkeys App.tsx:17-34).
- RunManifest v1 is strict exactKeys with canonical-JSON identity (runManifest.ts:70-114,477-489) — EXPLICITLY UNTOUCHED; DetectionSnapshot is a new sibling document (canonical-JSON + sha256 conventions reused).
- VIIRS footprint: scan/track are pixel dimensions in km; at 30 m cells a 375 m footprint spans >100 cells — basis for center-cell-only ignition.
- FIRMS CSV timestamps: acq_date (UTC date) + acq_time (HHMM UTC); all cutoff math in UTC ms.
- Detections mode scopes to the PUBLISHED generation (store lifecycle, store.ts:91-99); a generation swap while in-mode invalidates the candidate set.

## Blast radius (predicted)

- NEW src/engine/data/firmsDetections.ts — CSV parse/validate, candidate model, outcome taxonomy, DetectionSnapshot (parse/canonicalize/export/import)
- src/engine/data/sources.ts — FIRMS entry wording + status 'wired'
- src/state/store.ts — mode state, candidate set, filters, accept/reject, tick-0 handoff, snapshot export/import
- src/App.tsx — mode-aware chrome, hotkey suspension (I12 pattern)
- UI: MapView.tsx (candidate markers + footprint ellipses), StatusBar.tsx (mode entry), NEW inspection surface (file-drop, candidate list, filter controls, confirm), Legend.tsx (candidate/excluded marker entries)
- Tests: src/engine/__tests__/ (header/row validation, cutoff boundary, confidence toggle, dedupe, bounds, unburnable, snapshot round-trip + replay, generation-mismatch rejection), src/ui/__tests__/ (inspection flow, mode chrome)
- Explicit non-goals: runManifest.ts, completeProfile.ts, runBundle.ts untouched; no SpreadFactor; no live network fetch; no staged ignitions; no cross-generation replay

## Evidence

- src/engine/data/sources.ts:15-55 — keyless wired sources; FIRMS planned entry with "free map key"
- src/ui/MapView.tsx:99-101 — click → igniteAtLngLat
- src/state/store.ts:76,820 — igniteAtLngLat → engine.ignite via lngLatToCell
- src/state/store.ts:207-215 — provider wiring per generation
- src/engine/types.ts:8-12 — factor seam mentions FIRMS (explicitly NOT this idea's seam)
- src/engine/data/runManifest.ts:70-114,477-489 — strict v1 schema + canonical-JSON identity (untouched)
- Probe 2026-07-16: FIRMS CSV 200/keyless/no-CORS, documented column schema; WFIGS ArcGIS 200/keyless/CORS *

_Promoted from improvement P11 (vision, effort L)._

_Promoted from idea I13._

## Human answer (2026-07-18T22:14:10.512Z)

Proceed via the sanctioned recovery path: reclaim T13 (worktree/commits already preserved, no rework needed) and re-run gate + fresh review + land through the normal flow to clear the stuck landing/review state. Do not bypass the state machine with a manual git merge.

## Blast radius (predicted)

- src/engine/data/firmsDetections.ts
- src/engine/data/sources.ts
- src/state/store.ts
- src/App.tsx
- src/ui/MapView.tsx
- src/ui/StatusBar.tsx
- src/ui/Legend.tsx
- src/engine/__tests__/
- src/ui/__tests__/
