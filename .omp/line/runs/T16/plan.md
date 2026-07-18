# T16 plan — per-control effect provenance for EnvironmentPanel

## Approach

1. New engine-side `src/engine/envEffects.ts`:
   - `SpreadConsumer` id type (3 canonical engine mechanisms + open extension).
   - `EnvFieldEffect` = `{ spread: readonly SpreadConsumer[]; risk: boolean }`.
   - `ENV_FIELD_EFFECTS: Record<keyof EnvironmentState, EnvFieldEffect>` — the
     declared record. Assigning an object literal to this exact `Record<K,V>`
     type is itself the compile-time exhaustiveness enforcement (TS requires
     every key present, rejects any key that isn't).
   - `mergeEnvFieldEffects` — pure merge helper (static declaration + factor
     reads → effective record).
   - `envFieldBadgeText` / `envFieldBadgeClass` / `envFieldTooltip` — the
     single source of truth EnvironmentPanel renders from (no duplicated
     hardcoded strings in the panel).
2. `src/engine/factors.ts`: optional `envReads` field on `SpreadFactor`;
   `FactorRegistry.effectiveEnvEffects()` merges registered factors' declared
   reads on top of `ENV_FIELD_EFFECTS`.
3. `src/ui/controls/Slider.tsx` + `src/ui/controls/WindDial.tsx`: optional
   `badge` prop (text/className/title), rendered inline — no layout upheaval.
4. `src/ui/panels/EnvironmentPanel.tsx`: derive each control's badge from
   `ENV_FIELD_EFFECTS` via a tiny `envBadge(field)` lookup, pass to each
   control.
5. `src/styles/global.css`: `badge-env-spread` / `badge-env-risk-only`
   modifier classes + small layout tweaks (`slider-label-group`,
   `dial-readout .badge`) so the badge doesn't collide with existing
   right-aligned value/readout text.
6. `src/engine/data/sources.ts`: correct the stale open-meteo consumer
   string.
7. Tests:
   - `src/engine/__tests__/envEffects.test.ts` — exhaustiveness, badge/tooltip
     derivation, `FactorRegistry.effectiveEnvEffects` (empty registry ==
     static declaration; synthetic factor surfaces its read; dedup), and
     `mergeEnvFieldEffects` unit tests.
   - `src/engine/__tests__/engine.test.ts` — replace the single RH/temp
     inertness test (line 274) with a table-driven describe over
     `ENV_FIELD_EFFECTS`: risk-only fields get extreme-perturbation
     burn-invariance + risk-score-changes proof; spread fields get
     burn-outcome-changes proof.
   - `src/ui/__tests__/EnvironmentPanel.test.ts` — badge text/class/tooltip
     content assertions, built from the real `envEffects` exports (not
     hand-typed literals) so the test can't drift from the panel's actual
     source of truth.

## Test plan

- `npx tsc --noEmit` — exhaustiveness is a compile-time contract; must be
  clean.
- Focused vitest runs: `envEffects.test.ts`, `engine.test.ts`,
  `EnvironmentPanel.test.ts`.
- Mutation test: temporarily undeclare `windFromDeg`'s spread consumers,
  confirm engine/envEffects/UI tests fail across all three layers, then
  revert.
