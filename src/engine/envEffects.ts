import type { EnvironmentState } from './types';

/**
 * Concrete engine mechanisms that can consume an {@link EnvironmentState}
 * field for spread. The three below are the mechanisms the production
 * engine actually reads today (engine.ts:474-483 Rothermel midflame wind,
 * engine.ts:534-555 ember transport, the terrain wind solve's field path).
 * `(string & {})` keeps literal-type autocomplete for these while still
 * accepting a factor-declared consumer id beyond the three canonical ones —
 * SpreadFactor.envReads is an open extension point (factors.ts), not a
 * closed enum.
 */
export type SpreadConsumer =
  | 'rothermel-midflame-wind'
  | 'ember-transport'
  | 'terrain-wind-solve'
  | (string & {});

/** Human-readable label for a canonical spread consumer, used in tooltips. */
export const SPREAD_CONSUMER_LABELS: Record<'rothermel-midflame-wind' | 'ember-transport' | 'terrain-wind-solve', string> = {
  'rothermel-midflame-wind': 'Rothermel midflame wind speed/direction',
  'ember-transport': 'ember transport (spotting)',
  'terrain-wind-solve': 'terrain wind solve',
};

/**
 * What one {@link EnvironmentState} field actually drives: `spread` lists
 * the concrete engine mechanisms that read it during a spread computation
 * (empty = none — the field never reaches Rothermel/ember/terrain-wind);
 * `risk` records whether it feeds the heuristic risk composite (risk.ts).
 */
export interface EnvFieldEffect {
  readonly spread: readonly SpreadConsumer[];
  readonly risk: boolean;
}

const WIND_SPREAD_CONSUMERS: readonly SpreadConsumer[] = [
  'rothermel-midflame-wind',
  'ember-transport',
  'terrain-wind-solve',
];

/**
 * Declared, compiler-enforced per-field effect record. The `Record<keyof
 * EnvironmentState, EnvFieldEffect>` annotation is the enforcement
 * mechanism: this is an object literal assigned to that exact mapped type,
 * so TypeScript requires every key of EnvironmentState to be present
 * (missing key → compile error) and rejects any key that isn't one (excess
 * property → compile error). Adding a field to EnvironmentState without
 * adding an entry here fails `tsc`/`vite build`, not just a test — see
 * envEffects.test.ts for the accompanying behavioral proof that each
 * declaration is honest.
 *
 * Derivation from actual consumption is not statically possible (the
 * production factor registry is empty — store.ts `factors: []` — and
 * `SpreadFactor.influence` is an opaque function), so this is a maintained
 * declaration, not a computed fact. `FactorRegistry.effectiveEnvEffects()`
 * (factors.ts) merges in any factor-declared reads on top of this base.
 */
export const ENV_FIELD_EFFECTS: Record<keyof EnvironmentState, EnvFieldEffect> = {
  windSpeedMps: { spread: WIND_SPREAD_CONSUMERS, risk: true },
  windFromDeg: { spread: WIND_SPREAD_CONSUMERS, risk: true },
  relHumidityPct: { spread: [], risk: true },
  airTempC: { spread: [], risk: true },
};

/** Deep-clones one field's declared record so callers can merge without mutating a shared instance. */
function cloneEffect(effect: EnvFieldEffect): EnvFieldEffect {
  return { spread: [...effect.spread], risk: effect.risk };
}

/**
 * Merges the static declaration with zero or more factor-declared env
 * reads (factors.ts `SpreadFactor.envReads`). Additive only — a factor can
 * add spread consumers to a field, never remove the static declaration or
 * change its `risk` flag (factors influence ignition probability, not the
 * risk composite). With no reads supplied this returns a value equal to
 * `base` (verified in envEffects.test.ts).
 */
export function mergeEnvFieldEffects(
  base: Record<keyof EnvironmentState, EnvFieldEffect>,
  factorReads: readonly Partial<Record<keyof EnvironmentState, readonly SpreadConsumer[]>>[],
): Record<keyof EnvironmentState, EnvFieldEffect> {
  const merged: Record<keyof EnvironmentState, EnvFieldEffect> = {
    windSpeedMps: cloneEffect(base.windSpeedMps),
    windFromDeg: cloneEffect(base.windFromDeg),
    relHumidityPct: cloneEffect(base.relHumidityPct),
    airTempC: cloneEffect(base.airTempC),
  };
  for (const reads of factorReads) {
    for (const key of Object.keys(reads) as (keyof EnvironmentState)[]) {
      const consumers = reads[key];
      if (!consumers || consumers.length === 0) continue;
      const target = merged[key];
      const additions = consumers.filter((c) => !target.spread.includes(c));
      if (additions.length === 0) continue;
      merged[key] = { spread: [...target.spread, ...additions], risk: target.risk };
    }
  }
  return merged;
}

/** Field label used in UI badge tooltips. */
export const ENV_FIELD_LABELS: Record<keyof EnvironmentState, string> = {
  windSpeedMps: 'wind speed',
  windFromDeg: 'wind direction',
  relHumidityPct: 'relative humidity',
  airTempC: 'air temperature',
};

/** Short badge text rendered inline on the control, derived from the declared effect. */
export function envFieldBadgeText(effect: EnvFieldEffect): string {
  if (effect.spread.length > 0) return effect.risk ? 'SPREAD + RISK' : 'SPREAD ONLY';
  return effect.risk ? 'RISK ONLY' : 'NO EFFECT';
}

/** CSS modifier class for the badge, so risk-only controls read as visibly distinct from spread controls. */
export function envFieldBadgeClass(effect: EnvFieldEffect): string {
  return effect.spread.length > 0 ? 'badge-env-spread' : 'badge-env-risk-only';
}

/** Tooltip naming the exact consumers this field drives, per the declared record. */
export function envFieldTooltip(field: keyof EnvironmentState, effect: EnvFieldEffect): string {
  const label = ENV_FIELD_LABELS[field];
  const spreadText = effect.spread.length > 0
    ? effect.spread.map((c) => SPREAD_CONSUMER_LABELS[c as keyof typeof SPREAD_CONSUMER_LABELS] ?? c).join(', ')
    : 'no spread model consumer — never reaches Rothermel, ember transport, or the terrain wind solve';
  const riskText = effect.risk ? 'the heuristic risk score' : 'not read by the heuristic risk score';
  return `Drives ${label}: ${spreadText}. Also feeds ${riskText}. Dead-fuel moisture, Rothermel's actual dryness input, comes from the gridMET/Nelson provider — not this control.`;
}
