# T15 handoff

- `ADOPTED_CALIBRATION_MANIFEST` (src/engine/calibration/adoptedManifest.ts) is
  the ONLY adoption switch. To adopt: run `npm run calibrate`, review its
  manifest, run `scripts/seedCalibrationAdoption.ts <manifest.json>` for the
  one-shot held-out comparison, and if adoptable, edit that one constant in a
  reviewed commit recording the candidate id + old/new held-out scores.
- No real `SpreadFactor` is registered anywhere in this repo (`factors: []`
  everywhere) — the 4 `factorWeight:*` calibration parameters are inert on
  the training objective by construction until a real factor exists. Don't
  "fix" this by faking factor sensitivity; wire a real factor's `envReads`/
  `influence` through `FactorRegistry` first, T15's schema/badges pick it up.
- `store.ts`'s `factorViews()` now takes a third `factorOrigins` arg; any new
  call site constructing `FactorView[]` must supply it (defaults absent id ->
  literature via `LITERATURE_ORIGIN` fallback in the function itself).
- T17 (queued, conflicts on store.ts): my store.ts edits touch imports (line
  ~21/38), `FactorView`/`SimStore` interfaces (~line 42/74), `factorViews`/
  `initialParameterOrigins`/`makeSpec` (~line 176-268), `publishState` (~638),
  initial-state builder (~790-792), and `setFactorWeight`/`setSpreadScale`
  (~871-872) — rebase carefully around those regions.
- `npm run calibrate`'s real-fixture cost is ~0.35-1s/replay-eval; default
  config (20-sweep budget) typically converges in ~7 sweeps (~15-20s wall).
- `scripts/calibrate.ts` reads an OPTIONAL 3rd argv as a JSON
  `CalibrationRunConfig` override — used only by
  `runCalibration.test.ts`'s one real CLI-subprocess test to stay fast;
  plain `npm run calibrate` is unaffected.
