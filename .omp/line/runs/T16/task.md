# T16 — Make every environment control honest about its model effect

status: queued · rework: 0 · created: 2026-07-18T17:29:15.524Z

## Spec

## Pitch

The Environment panel presents wind, humidity, and temperature as peers, but only wind reaches the spread model; RH and temperature feed the explicitly-heuristic risk chip alone. Users can move two of the four controls without changing the simulated fire and are not told. Make every environment control declare — and prove — what it actually drives.

## Goal

Per-control effect provenance in EnvironmentPanel, backed by a declared, compiler-enforced metadata record and table-driven behavioral proof. Wind dial + WIND SPEED render a 'SPREAD + RISK' badge; REL. HUMIDITY and AIR TEMP render 'RISK ONLY' — each with a tooltip naming the exact consumers (Rothermel midflame wind / ember transport / terrain wind solve vs heuristic risk score only, with a pointer that dead-fuel moisture comes from the gridMET/Nelson provider). The record `Record<keyof EnvironmentState, EnvFieldEffect>` lives engine-side; adding a field to EnvironmentState fails compilation until declared, and a paired-engine perturbation suite proves every declaration. One peripheral honesty fix rides along: sources.ts open-meteo consumer string stops naming factors that no longer exist. No spread behavior changes.

## Decided

- Badges + tooltips (no layout upheaval): inline badge per control — SPREAD + RISK for windSpeedMps/windFromDeg; RISK ONLY for relHumidityPct/airTempC. Tooltips name concrete consumers. Live/manual mode interplay stays in the existing SOURCE row.
- Mechanism: NEW engine-side module (e.g. src/engine/envEffects.ts) exporting a declared `Record<keyof EnvironmentState, EnvFieldEffect>`, EnvFieldEffect = { spread: readonly SpreadConsumer[] (empty = none), risk: boolean } with SpreadConsumer ids like 'rothermel-midflame-wind' | 'ember-transport' | 'terrain-wind-solve'. Compiler exhaustiveness (Record over keyof) forces declaration of any future EnvironmentState field. P17's "derive from factor contracts" is REPLACED — the production factor registry is empty; derivation from consumption is not statically possible. Declaration + behavioral proof is the honest mechanism.
- Factor extension seam kept honest: SpreadFactor gains an OPTIONAL declared-env-reads field; FactorRegistry.register merges those into the effective effect record, so a future registered factor consuming an env field surfaces in the UI automatically. No production factor exists today; the merge path is covered by a unit test with a synthetic factor.
- Behavioral proof (table-driven over the record): for every field declaring spread consumers, a paired-engine perturbation (same seed/providers/grid, one field differing) MUST change burn outcome on a fixture scenario; for every risk-only field, extreme perturbation MUST leave burn history byte-identical while computeRiskScore changes. Generalizes and subsumes engine.test.ts:274.
- Periphery: sources.ts:21 open-meteo consumer string corrected to name real consumers (environment field → Rothermel midflame/ember transport; RH/temp → heuristic risk). FactorsPanel's vestigial "0/0 ACTIVE" state and risk-chip wording are explicit NON-GOALS (separate concerns).

## Acceptance criteria

- Metadata exhaustiveness: every key of EnvironmentState has an effect entry; a test (or the type system alone, demonstrated by a compile-time assertion) proves that adding an undeclared field cannot build.
- UI truth: EnvironmentPanel renders the declared badge per control from the record (not hardcoded strings duplicated in the panel); risk-only controls visibly distinct; tooltips name the declared consumers; badge/tooltip content asserted in src/ui/__tests__/EnvironmentPanel.test.ts.
- Behavioral proof, spread fields: perturbing windSpeedMps (and windFromDeg) with fixed seed changes burn outcome on the fixture scenario.
- Behavioral proof, risk-only fields: extreme relHumidityPct/airTempC perturbation leaves burn history (state + ignitionTick) byte-identical while the risk score differs — table-driven from the record so a future mis-declared field fails automatically.
- Factor merge: a synthetic registered SpreadFactor declaring an env read surfaces that consumer in the effective record (unit test); with no factors registered, the effective record equals the static declaration.
- sources.ts: open-meteo consumer text no longer references nonexistent factors; catalog test (if any) updated.
- No behavior change: engine spread output for identical inputs is byte-identical before/after the change (no new reads in the hot path); existing tests pass unchanged except the generalized 274 case.

## Constraints (grounded in code)

- Env consumption points to encode: midflameWindSpeedMps + wind direction vector in Rothermel calls (engine.ts:474-483), ember transport wind (engine.ts:534-555), terrain wind solve (wind speed/direction enter the solved field path), computeRiskScore(env) (engine.ts:423, risk.ts:17-22). relHumidityPct/airTempC have NO spread consumer today.
- EnvironmentState keys today: windSpeedMps, windFromDeg, relHumidityPct, airTempC (types.ts; completeProfile ENVIRONMENT_KEYS at data/completeProfile.ts:101).
- Production registry is empty (store.ts:217 factors: []); factors.ts holds the SpreadFactor contract — the optional declared-reads field is additive and MUST NOT break existing registrations (none in production, some in tests).
- Perturbation tests reuse the paired-engine determinism pattern of engine.test.ts:274-279.
- Import direction: EnvironmentPanel (ui) imports the record from engine-side; the record must not import UI code.
- setEnvField rebuild semantics (generation supersede; env recorded in manifests) are OUT of badge semantics — badges describe spread/risk consumption only; tooltip may note that all env values are recorded in the run manifest.
- Risk chip is already documented as heuristic (risk.ts:3-8); no chip changes.

## Blast radius (predicted)

- NEW src/engine/envEffects.ts — declared record + EnvFieldEffect types + merge with registered factors
- src/engine/factors.ts — optional declared-env-reads field on SpreadFactor; registry merge helper
- src/ui/panels/EnvironmentPanel.tsx — badges + tooltips driven by the record
- src/engine/data/sources.ts — open-meteo consumer string correction
- src/engine/__tests__/ — table-driven perturbation suite (generalizing engine.test.ts:274), factor-merge unit test
- src/ui/__tests__/EnvironmentPanel.test.ts — badge/tooltip rendering
- Explicit non-goals: FactorsPanel empty-state rework; risk-chip wording; any spread behavior change; manifest/schema changes

## Evidence

- src/ui/panels/EnvironmentPanel.tsx:37-73 — four controls + SOURCE row + existing RH tooltip
- src/engine/risk.ts:3-22 — heuristic risk composite (sole RH/temp consumer)
- src/engine/engine.ts:419-423,474-483,534-555 — env consumption points
- src/engine/__tests__/engine.test.ts:274-279 — existing RH/temp inertness proof (paired engines)
- src/state/store.ts:217 — factors: [] (empty production registry); src/engine/factors.ts — contract only; src/engine/factors/ does not exist
- src/engine/data/completeProfile.ts:101 — ENVIRONMENT_KEYS (env recorded in manifest identity)
- src/engine/data/sources.ts:21 — stale "wind & moisture factors" consumer string

_Promoted from improvement P17 (vision, effort S)._

_Promoted from idea I16._

## Blast radius (predicted)

- src/engine/envEffects.ts
- src/engine/factors.ts
- src/ui/panels/EnvironmentPanel.tsx
- src/engine/data/sources.ts
- src/engine/__tests__/
- src/ui/__tests__/EnvironmentPanel.test.ts
