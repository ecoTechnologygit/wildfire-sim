# T15 plan

## Goal
Bounded, versioned parameter calibration: schema (spreadScale + 4 factor
weights), offline `npm run calibrate` fitting T7's training fixture + L2
penalty, parameter-recovery-proven optimizer, adoption gate + interlock, and
SimulationPanel/FactorsPanel provenance badges.

## Key research finding (changes scope, documented in decision.md)
Production `FactorRegistry` is empty everywhere (`store.ts` constructs every
engine with `factors: []`; `completeProfile.ts`'s `SUPPORTED_FACTOR_IDS = []`;
T7's own `validation/replay.ts` hardcodes `factors: []`). No wind/slope/fuel/
moisture `SpreadFactor` exists in this repo — those physics inputs already
flow directly into Rothermel. The card's "4 registered factor weights" is
therefore forward-looking infrastructure, not calibration of live physics
knobs. Built the schema/objective/optimizer/badges generically so they are
exactly correct today (spreadScale has real signal; factor weights honestly
show zero training-loss sensitivity, verified by test) and become fully live
the moment a real factor is registered.

## Files to touch (blast radius, as predicted)
- NEW `src/engine/calibration/`: schema, provenance, trainingFixture (hygiene-
  critical), replayAdapter (thin T7 adapter), objective, optimizer,
  sensitivity, candidate (manifest), report, runCalibration (orchestrator),
  adoptionGate, adoptedManifest (single adoption constant, null in v1)
- NEW `scripts/calibrate.ts`, `scripts/seedCalibrationAdoption.ts`
- NEW `src/engine/__tests__/calibration/*`, `src/engine/__tests__/storeCalibration.test.ts`,
  `src/ui/__tests__/{SimulationPanel,FactorsPanel}CalibrationBadge.test.ts`
- EDIT `package.json` (worktree-local `write`, verified), `src/state/store.ts`
  (origin tracking + single adoption read point), `src/ui/panels/{SimulationPanel,FactorsPanel}.tsx`
  (badges), `src/styles/global.css` (badge-literature/badge-fitted classes)

## Test plan
- schema: 5-scalar shape, bounds vs. FactorRegistry.setWeight clamp + completeProfile
  domain (behavioral), strict parsing, fixed-constant citations.
- optimizer: parameter recovery from synthetic objective (no fixtures), monotonic
  trajectory, boundary-suspect flagging, clamped-proposal counting, determinism.
- objective: loss/penalty math, bounds clamping, architecture test proving
  factor weights don't reach the replay (real fixture, cheap via cache).
- hygiene: source-text + behavioral proof the optimizer path cannot load held-out.
- adoptionGate: improvement + ratchet accept/reject matrix.
- runCalibration: byte-identical two-run determinism, objective reproducibility
  (recompute matches), manifest round-trip, report honesty text, sensitivity
  shape, one CLI smoke test (`npm run calibrate` end-to-end).
- store: spreadScaleOrigin literature->manual on real setSpreadScale, persists
  across regeneration; setFactorWeight no-op guard preserved.
- UI: badge text/class for all three origins on both panels (mocked store).
