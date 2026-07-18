# T16 decisions

## windFromDeg declared `risk: true` despite computeRiskScore not reading it numerically

`risk.ts`'s formula literally reads only `env.windSpeedMps` (not
`windFromDeg`) for its wind term. The task card's Decided section is
explicit and unambiguous, though: "SPREAD + RISK for windSpeedMps/windFromDeg
... RISK ONLY for relHumidityPct/airTempC." I declared `windFromDeg.risk =
true` to honor that literal badge mapping, treating wind direction and speed
as one inseparable physical input (same WindDial + paired slider,
recorded together in the SOURCE row and the run manifest) rather than
splitting badge semantics by which literal numeric field the formula reads.

This is a documented judgment call, not hidden: `envEffects.ts` explains the
rationale in its top comment. It does not create a self-contradicting test —
the "risk-only fields" behavioral proof (engine.test.ts) buckets fields by
`spread.length === 0`, not by the `risk` boolean, so it only ever exercises
`relHumidityPct`/`airTempC` regardless of `windFromDeg.risk`. No test
asserts "if risk===true, perturbing only that field must move
computeRiskScore" — writing one would immediately fail for `windFromDeg`
given the true formula, so I deliberately did not add it; that guarantee is
out of scope per the card (only the risk-only *and* spread-field behavioral
proofs are required).

## Badge text bucketing: spread presence wins, `risk` flag governs the tail

`envFieldBadgeText`: `spread.length > 0` → `'SPREAD + RISK'` or
`'SPREAD ONLY'` (by `risk`); else `'RISK ONLY'` or `'NO EFFECT'`. This keeps
the mapping mechanical and derived from the record (not per-control
hardcoded strings), while producing exactly the four decided labels for
today's four fields.

## Factor merge is a pure engine-side mechanism, not wired into the UI today

The card says: "No production factor exists today ... the merge path is
covered by a unit test with a synthetic factor." Production's `FactorRegistry`
is built with `factors: []` (store.ts) and the UI has no live access to a
`FactorRegistry` instance (only a plain `FactorView[]` projection). So
`EnvironmentPanel` renders directly from the static `ENV_FIELD_EFFECTS`
declaration — which is honest today because the effective record equals the
static one with zero registered factors. `FactorRegistry.effectiveEnvEffects()`
exists and is proven by `envEffects.test.ts`, ready for a future factor (or a
future UI wiring) to consume; wiring the panel to a live engine's effective
record was explicitly out of blast radius for this card (no production
factor exists to surface).

## SpreadConsumer is an open string union, not a closed enum

`(string & {})` keeps IDE literal-autocomplete for the three canonical
mechanisms while letting `SpreadFactor.envReads` declare an arbitrary
descriptive consumer id for a hypothetical future factor (proven by the
synthetic-factor tests) — factors are an open extension point (factors.ts),
so their declared consumers shouldn't be constrained to the engine's three
built-in mechanisms.

## Rejected: computing effect from a "reads" registry

The card itself rules this out: "Derivation from consumption is not
statically possible (production factor registry is empty)." I did not
attempt static analysis of `engine.ts`/`rothermel.ts` call sites; the
declared record plus the behavioral perturbation suite is the mechanism, as
decided.
