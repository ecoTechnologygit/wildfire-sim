# T16 handoff

- `src/engine/envEffects.ts` is the single source of truth for what an
  `EnvironmentState` field drives. Adding a field to `EnvironmentState`
  (types.ts) will not compile until you add an entry to `ENV_FIELD_EFFECTS`
  here — then add it to the `RISK_ONLY_EXTREMES`/`SPREAD_PERTURBATIONS`
  tables in `engine.test.ts`'s generalized describe block so the behavioral
  proof actually exercises it (a missing table entry throws, it doesn't
  silently pass).
- `FactorRegistry.effectiveEnvEffects()` exists but nothing wires it into the
  UI yet (production registers zero factors). If a real factor with
  `envReads` ever ships, EnvironmentPanel will need to read from
  `engine.registry.effectiveEnvEffects()` instead of the static
  `ENV_FIELD_EFFECTS` import — currently they're equal by construction, not
  by wiring.
- Badge/tooltip strings live only in `envEffects.ts`
  (`envFieldBadgeText`/`envFieldBadgeClass`/`envFieldTooltip`); don't
  hardcode badge text in panels again.
- `Slider`/`WindDial` gained an optional `badge` prop — reusable by any other
  panel that wants the same inline provenance badge pattern.
