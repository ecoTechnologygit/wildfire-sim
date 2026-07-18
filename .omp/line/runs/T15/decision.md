# T15 decisions

## The card's "4 registered factor weights" don't exist in production — built anyway, honestly
Read the actual code (not just the card) before designing: `store.ts` always
constructs `SimulationEngine` with `factors: []`; `completeProfile.ts`'s
`SUPPORTED_FACTOR_IDS = []`; T7's `validation/replay.ts` also hardcodes
`factors: []`. Wind/slope/fuel/moisture are Rothermel inputs, not
`FactorRegistry` `SpreadFactor`s, anywhere in this repo today.

Rejected alternatives:
- **Invent 4 real SpreadFactor implementations to make the weights "real".**
  Out of scope (blast radius names no new physics files; card's non-goals
  forbid touching engine physics/behavior without adoption) and would itself
  be a behavior change requiring its own review.
- **Drop the 4 factor-weight parameters, ship spreadScale-only.** Contradicts
  the card's explicit "5 scalars" acceptance criterion and the schema
  precedent (`FactorRegistry.setWeight` clamp) the card cites as evidence.
- **Fork `runHeadlessReplay` to accept factors, wiring in synthetic weight
  effects.** Would fork T7's read-only-reused replay harness — explicitly
  prohibited ("no forked metric or manifest definitions in calibration code").

**Chosen:** declare the schema generically (spreadScale + one weight per
`factorId` in a small `FACTOR_WEIGHT_IDS` list matching the card's named
ids), let the training objective be exactly what the real T7 replay
harness actually computes (only spreadScale reaches it), and PROVE the
honest consequence by test (`objectiveArchitecture.test.ts`: factor-weight
perturbation changes only the L2 penalty term, never training loss). This
satisfies every acceptance criterion literally and is mathematically
correct given the current codebase — not a fabricated result.

## factorWeight literature default = 0.5, not 1
`FactorRegistry`'s registration-time `defaultWeight: 1` convention (seen in
every example/test factor) is a per-implementation choice, not a physical
literature constant applicable to a not-yet-implemented factor. Setting the
calibration schema's default to 1 would coincide with the upper bound of the
[0,1] range, so the L2 penalty would always pull an untouched parameter onto
a schema bound — permanently defeating "boundary-landing fits are flagged
in the report" as a real signal (verified empirically: an early version of
`runCalibration()` always reported all 4 factor weights as boundary-suspect,
even under zero real signal). 0.5 sits at the bounds' midpoint, so a genuine
boundary landing (spreadScale in this repo's real fixture DOES land at a
bound — flagged correctly) stays a meaningful, rare signal.

## Deterministic optimizer: Hooke-Jeeves-style coordinate pattern search
Chosen over gradient-based methods (no analytic gradient — the objective
runs the real SimulationEngine) and over full grid/random search (needs to
converge in a bounded, cheap iteration budget against a real ~0.3-0.4s/eval
replay). Parameters are normalized into [0,1] (log-mapped for spreadScale)
so step sizes are comparable; `seed` fixes coordinate visiting order via a
seeded Fisher-Yates (mulberry32, reusing the repo's existing PRNG). Only
strictly-improving moves are accepted, so the trajectory is monotonic and
reproducible by construction — no reliance on RNG for correctness, only for
the (still fully deterministic) visiting order.

Rejected: asserting "changed seed -> different trajectory" in a test. For
this schema's SEPARABLE objective (each parameter's contribution is
independent), full-sweep-end objective values are order-invariant, so two
seeds legitimately converge to identical per-sweep totals. Asserting
divergence would have been asserting a false property of a correct
algorithm; dropped that test rather than force a misleading assertion.

## Held-out interlock: two loaders, two scripts, never one path
`src/engine/calibration/trainingFixture.ts` hardcodes exactly one manifest
path (`hirz-2018/manifest.json`) and contains zero references to the
held-out fixture or T7's dual-role `loadCatalog()` — proven by
`calibrationHygiene.test.ts` via source-text scan (comments stripped, so
documentation prose naming what the module does NOT do can't create a false
positive) plus behavioral assertion. The one-shot held-out comparison lives
ONLY in `scripts/seedCalibrationAdoption.ts` (new, sibling to T7's
`seedHeldOutBaseline.ts`), which is the sole importer of `loadCatalog()` for
calibration purposes. `adoptionGate.ts` itself never loads fixtures — it's a
pure function over already-computed scores, reusing T7's
`evaluateHeldOutRatchet` unchanged.

## Adoption is a single data-carried constant, not a store action
`src/engine/calibration/adoptedManifest.ts` exports one
`ADOPTED_CALIBRATION_MANIFEST: AdoptedCalibrationManifest | null`, `null` in
this task. `store.ts` reads it exactly once (initial-state + `makeSpec`'s
spreadScale default fallback) rather than exposing a runtime "adopt" action
— adoption is a reviewed commit that edits this one file, per the card's
"data-carried manifest reference, not scattered constant edits" constraint.
Because it's `null`, `DEFAULT_TUNING.spreadScale` flows through exactly as
before; `npm test` (full 486-test suite) and `npm run validate` are
byte-identical to pre-T15 (verified).

## Training objective: transparent weighted-sum loss (not a literature claim)
`trainingLossFromScores` sums four already-independent T7 metrics after
per-unit normalization (IoU gap, boundary distance in grid cells, arrival
exceedance in ticks, arrival fraction gap). Documented explicitly as a
deliberately simple, untuned scalarization — T7 itself keeps every metric
independent for the same honesty reason, and the L2 penalty (not the loss
shape) is what guards against n=1 overfitting.
