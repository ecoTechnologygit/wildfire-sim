# T15 — Calibrate spread parameters on training fires, gated by held-out replay

status: queued · rework: 0 · created: 2026-07-18T17:29:12.446Z

## Spec

## Pitch

The global ROS scale and factor weights are manually adjustable with no evidence-backed fitting process; manual tuning is unauditable and can conceal physics regressions. Add a bounded, versioned calibration process that fits designated parameters against T7's historical training fires and displays whether active values are literature defaults, fitted, or manual.

## Goal

PREREQUISITE: T7 (historical replay harness) merged — this card is not claimable before that. Then: a versioned, bounded calibratable-parameter schema ({spreadScale} ∪ {weight per registered factor}, 5 scalars); a deterministic offline `npm run calibrate` Node script that minimizes T7's training-fire metrics (via a thin adapter over src/engine/validation/) plus an L2 penalty toward literature defaults, emitting a byte-reproducible candidate parameter manifest, training report, and one-at-a-time sensitivity table; machinery proven by a parameter-recovery test on synthetic observations; adoption of a fitted manifest only via an explicit reviewed commit recording a ONE-SHOT held-out comparison (improvement required, ratchet bounds still passing); SimulationPanel/FactorsPanel origin badges (LITERATURE | FITTED·<manifest-id> | MANUAL) make tuning provenance visible. No behavior changes unless a fitted manifest is adopted.

## Decided

- T7 relationship: one full-scope card, hard prerequisite T7 merged. Objective, fixture manifests, training/held-out roles, and ratchet bounds are T7's committed definitions, reused read-only via a thin adapter — forking any of them is prohibited.
- Calibratable set v1: spreadScale + the 4 registered factor weights (wind/slope/fuel/moisture). maxSpreadProb FIXED — it doubles as the CFL-style front-speed ceiling (types.ts:256-260); a physics guard, not a fit parameter. All cited literature constants (rothermel.ts/crown.ts/spotting.ts) fixed; none designated calibratable in v1.
- Bounds & penalty: spreadScale ∈ [0.5, 2] searched in log-scale; weights ∈ [0,1] (agreeing with FactorRegistry runtime clamps); L2 penalty toward literature defaults with strength recorded in the schema (objective fully reproducible from the manifest). A fit that lands on a bound is flagged suspect in the report.
- Runtime: OFFLINE Node script `npm run calibrate` (sibling of T7's `npm run validate`). Browser-compatible fitting DROPPED as a requirement. Deterministic derivative-free search: fixed seed, fixed iteration budget, logged trajectory.
- Reporting honesty: NO cross-validation claim at n=1 training fire. Reports = training objective + sensitivity table (one-at-a-time ± perturbations around the candidate). Schema reserves multi-fire CV fields for when T7's fixture set grows.
- Adoption interlock: optimizer NEVER reads held-out fixtures (module separation + hygiene test). Adoption = explicit reviewed commit recording candidate manifest hash + old/new one-shot held-out scores; requires held-out improvement AND ratchet bounds still passing. Held-out evaluation exactly once per candidate.
- Provenance UI: SimulationPanel (spreadScale) and FactorsPanel (per-weight) origin badges — LITERATURE | FITTED·<manifest-id> | MANUAL; any operator override flips the affected badge to MANUAL.

## Acceptance criteria

- Parameter schema: versioned canonical-JSON document with strict parsing (exactKeys pattern); per parameter: id, bounds, default, provenance (literature | fitted), and the fixed-constant exclusion list with citations; runtime clamps and schema bounds proven consistent by test.
- Determinism: two `npm run calibrate` runs from identical inputs emit byte-identical candidate manifests, reports, and sensitivity tables.
- Parameter recovery: from synthetic observed progressions generated at known θ*, the optimizer recovers θ* within stated tolerance starting from perturbed defaults — runs without historical fixtures.
- Objective reproducibility: the manifest records everything needed (fixture hashes, penalty strength, seed, budget) to recompute the exact objective value; a test recomputes and matches.
- Bounds enforcement: out-of-bounds proposals are clamped/rejected with recorded penalty; boundary-landing fits are flagged in the report; tested.
- Test-set hygiene: a test proves the calibrate entry point cannot load held-out-role fixtures (module-level separation, not convention).
- Adoption gate: fitted values become defaults only through a reviewed change containing candidate hash + old/new held-out scores; a candidate failing held-out improvement or ratchet bounds is unadoptable; tested via the gate logic, not process documentation alone.
- Provenance badges: badges render the correct origin for literature defaults, an adopted fitted manifest (with id), and after manual slider movement (MANUAL); tested.
- No-adoption regression: with no fitted manifest adopted, engine behavior, manifests, and existing tests are byte-for-byte unchanged.

## Constraints (grounded in code)

- PREREQUISITE: T7 merged. Its validation modules define IoU (macro + per-timestamp), symmetric mean perimeter distance, interval-censored arrival exceedance, fixture manifests, training/held-out roles, ratchet bounds. Read-only reuse; no forked metric or manifest definitions in calibration code.
- T7 v1 fixtures = 1 training + 1 held-out fire; that asymmetry is why CV is out and why the L2 penalty exists (overfitting guard).
- FactorRegistry clamps weights to [0,1] (factors.ts:108-110); factor weights enter as influence exponents — schema bounds must match runtime behavior exactly.
- spreadScale flows through GenerationSpec.tuning (store.ts:84,137,712) and CompleteProfileConfiguration validity domain (completeProfile.ts:187, spreadScale ∈ (0,100]); calibration bounds sit strictly inside. Parameter provenance is a SIBLING document (I12/I13 precedent) — RunManifest v1 stays byte-untouched.
- Adopting fitted defaults changes DEFAULT_TUNING/defaultWeight wiring — the change must be a data-carried manifest reference, not scattered constant edits, so the badge and the adopted manifest id stay coupled.
- Determinism conventions: canonical JSON, sha256, seeded iteration — repo-wide precedent.

## Blast radius (predicted)

- NEW src/engine/calibration/ — parameter schema, objective adapter (over src/engine/validation/), deterministic optimizer, sensitivity report, candidate/adopted parameter manifests
- NEW src/engine/__tests__/calibration/ — determinism, recovery, bounds, hygiene, gate logic, schema/clamp consistency
- package.json — `calibrate` script
- src/state/store.ts — adopted-manifest awareness + origin state for badges
- src/ui/panels/SimulationPanel.tsx, FactorsPanel.tsx — origin badges; src/ui/__tests__/ — badge behavior
- Interlocks read-only with src/engine/validation/ (T7)
- Explicit non-goals: no browser fitting; no calibration of maxSpreadProb or cited literature constants; no CV claims at n=1; no RunManifest schema change; no automatic adoption

## Evidence

- src/engine/factors.ts:58-110 — SpreadFactor contract, defaultWeight, registry clamps
- src/engine/types.ts:234-266 — SimTuning: spreadScale semantics; maxSpreadProb as CFL ceiling
- src/state/store.ts:84,137,712 — tuning flow; setSpreadScale
- src/engine/data/completeProfile.ts:187 — tuning validity domain
- src/ui/panels/SimulationPanel.tsx — current manual tuning surface
- .omp/line T7 — replay harness spec (metrics, fixtures, ratchet); code unmerged on line/T7, blocked on fixture licensing evidence

_Promoted from improvement P14 (vision, effort L)._

_Promoted from idea I15._

## Blast radius (predicted)

- src/engine/calibration/
- src/engine/__tests__/calibration/
- package.json
- src/state/store.ts
- src/ui/panels/SimulationPanel.tsx
- src/ui/panels/FactorsPanel.tsx
- src/ui/__tests__/
