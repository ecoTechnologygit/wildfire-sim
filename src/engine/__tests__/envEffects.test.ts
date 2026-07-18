import { describe, expect, it } from 'vitest';
import {
  ENV_FIELD_EFFECTS,
  envFieldBadgeClass,
  envFieldBadgeText,
  envFieldTooltip,
  mergeEnvFieldEffects,
  SPREAD_CONSUMER_LABELS,
  type EnvFieldEffect,
} from '../envEffects';
import { FactorRegistry, type SpreadFactor } from '../factors';
import { DEFAULT_ENV, type EnvironmentState } from '../types';

describe('ENV_FIELD_EFFECTS exhaustiveness', () => {
  it('declares exactly the keys of EnvironmentState — the Record<keyof EnvironmentState, …> annotation on the const above is the compile-time proof: deleting a declared key, or adding an EnvironmentState field without declaring it here, fails `tsc`/`vite build` before this test ever runs', () => {
    const declared = Object.keys(ENV_FIELD_EFFECTS).sort();
    const stateKeys = Object.keys(DEFAULT_ENV).sort();
    expect(declared).toEqual(stateKeys);
  });

  it('every declared consumer id has a known label or is otherwise a factor-declared extension', () => {
    for (const effect of Object.values(ENV_FIELD_EFFECTS)) {
      for (const consumer of effect.spread) {
        expect(typeof consumer).toBe('string');
        expect(consumer.length).toBeGreaterThan(0);
      }
    }
  });

  it('the fields with no spread consumer today are exactly relHumidityPct and airTempC', () => {
    const noSpread = (Object.keys(ENV_FIELD_EFFECTS) as (keyof EnvironmentState)[])
      .filter((field) => ENV_FIELD_EFFECTS[field].spread.length === 0)
      .sort();
    expect(noSpread).toEqual(['airTempC', 'relHumidityPct']);
  });
});

describe('badge/tooltip derivation from the record', () => {
  it('renders SPREAD + RISK for wind fields and RISK ONLY for humidity/temperature', () => {
    expect(envFieldBadgeText(ENV_FIELD_EFFECTS.windSpeedMps)).toBe('SPREAD + RISK');
    expect(envFieldBadgeText(ENV_FIELD_EFFECTS.windFromDeg)).toBe('SPREAD + RISK');
    expect(envFieldBadgeText(ENV_FIELD_EFFECTS.relHumidityPct)).toBe('RISK ONLY');
    expect(envFieldBadgeText(ENV_FIELD_EFFECTS.airTempC)).toBe('RISK ONLY');
  });

  it('gives spread and risk-only badges visibly distinct CSS classes', () => {
    expect(envFieldBadgeClass(ENV_FIELD_EFFECTS.windSpeedMps)).not.toBe(envFieldBadgeClass(ENV_FIELD_EFFECTS.relHumidityPct));
  });

  it('names the exact declared consumers in the tooltip, not a generic phrase', () => {
    const windTooltip = envFieldTooltip('windSpeedMps', ENV_FIELD_EFFECTS.windSpeedMps);
    expect(windTooltip).toContain(SPREAD_CONSUMER_LABELS['rothermel-midflame-wind']);
    expect(windTooltip).toContain(SPREAD_CONSUMER_LABELS['ember-transport']);
    expect(windTooltip).toContain(SPREAD_CONSUMER_LABELS['terrain-wind-solve']);

    const humidityTooltip = envFieldTooltip('relHumidityPct', ENV_FIELD_EFFECTS.relHumidityPct);
    expect(humidityTooltip).toContain('no spread model consumer');
    expect(humidityTooltip).toContain('gridMET/Nelson');
  });
});

describe('FactorRegistry.effectiveEnvEffects', () => {
  it('equals the static declaration when no factors are registered', () => {
    const registry = new FactorRegistry();
    expect(registry.effectiveEnvEffects()).toEqual(ENV_FIELD_EFFECTS);
  });

  it('surfaces a synthetic registered factor’s declared env read in the effective record without mutating the static declaration', () => {
    const registry = new FactorRegistry();
    const syntheticFactor: SpreadFactor = {
      id: 'synthetic-humidity-gate',
      label: 'Synthetic humidity gate',
      description: 'test-only factor that declares a spread-consumer read of relative humidity',
      source: { name: 'test', mode: 'synthetic' },
      defaultWeight: 1,
      envReads: { relHumidityPct: ['synthetic-humidity-gate-consumer'] },
      influence: () => 1,
    };
    registry.register(syntheticFactor);

    const effective = registry.effectiveEnvEffects();
    expect(effective.relHumidityPct.spread).toContain('synthetic-humidity-gate-consumer');
    expect(effective.relHumidityPct.risk).toBe(ENV_FIELD_EFFECTS.relHumidityPct.risk);
    expect(effective.windSpeedMps).toEqual(ENV_FIELD_EFFECTS.windSpeedMps);
    // The static declaration itself is untouched by the merge.
    expect(ENV_FIELD_EFFECTS.relHumidityPct.spread).toEqual([]);
  });

  it('deduplicates a factor-declared consumer that overlaps an already-declared one', () => {
    const registry = new FactorRegistry();
    const overlapping: SpreadFactor = {
      id: 'overlapping-wind-reader',
      label: 'Overlapping wind reader',
      description: 'declares a consumer already present on the static record',
      source: { name: 'test', mode: 'synthetic' },
      defaultWeight: 1,
      envReads: { windSpeedMps: ['rothermel-midflame-wind'] },
      influence: () => 1,
    };
    registry.register(overlapping);
    const effective = registry.effectiveEnvEffects();
    expect(effective.windSpeedMps.spread.filter((c) => c === 'rothermel-midflame-wind')).toHaveLength(1);
  });
});

describe('mergeEnvFieldEffects', () => {
  const base: Record<keyof EnvironmentState, EnvFieldEffect> = {
    windSpeedMps: { spread: ['rothermel-midflame-wind'], risk: true },
    windFromDeg: { spread: ['rothermel-midflame-wind'], risk: false },
    relHumidityPct: { spread: [], risk: true },
    airTempC: { spread: [], risk: true },
  };

  it('returns a value equal to base with no reads', () => {
    expect(mergeEnvFieldEffects(base, [])).toEqual(base);
  });

  it('is additive across multiple factor read declarations', () => {
    const merged = mergeEnvFieldEffects(base, [
      { relHumidityPct: ['factor-a'] },
      { relHumidityPct: ['factor-b'], airTempC: ['factor-c'] },
    ]);
    expect(merged.relHumidityPct.spread).toEqual(['factor-a', 'factor-b']);
    expect(merged.airTempC.spread).toEqual(['factor-c']);
    expect(merged.windFromDeg).toEqual(base.windFromDeg);
  });
});
