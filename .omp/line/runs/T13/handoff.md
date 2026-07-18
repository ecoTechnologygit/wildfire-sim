# T13 — Detections mode: handoff

- New `AppMode = 'live' | 'ensemble' | 'detections'`. Third dedicated mode
  follows the exact T12 pattern — read `firmsDetections.ts` + the
  `detection*` slice/actions in `store.ts` before adding a fourth mode.
- `filterFirmsRows`/`confirmDetections` (engine-side, pure, grid-parameterized)
  are the seam for a future second keyless source (WFIGS/NIFC, explicitly
  deferred) — same `DetectionCandidate`/outcome taxonomy should be reusable.
- `exportDetectionSnapshot`/`importDetectionSnapshot` exist and are tested but
  have **no UI affordance** (matches T12's un-wired ensemble manifest
  export/import) — a natural, low-risk follow-up if operators need it.
- `resolveDetectionConfirm` is the store's aliased import of
  `confirmDetections` from `firmsDetections.ts` (avoids a name collision with
  the store's own `confirmDetections()` action) — don't rename one without
  the other.
- `RunManifest`/`runBundle.ts`/`completeProfile.ts` are byte-untouched, as
  required; DetectionSnapshot only reuses `canonicalJson`/`sha256`/
  `runManifestSha256` (read-only reuse, no schema changes).
- Candidate list UI renders all rows unvirtualized — fine for typical
  per-region 24h/48h files at test scale; a very large 7d CSV would want
  virtualization before shipping to real operators.
