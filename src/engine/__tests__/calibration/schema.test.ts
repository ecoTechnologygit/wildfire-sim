import { describe, expect, it } from 'vitest';
import { FactorRegistry, type SpreadFactor } from '../../factors';
import {
  CALIBRATION_SCHEMA_V1,
  CalibrationSchemaError,
  clampToParameterBounds,
  findParameter,
  parseCalibrationSchema,
} from '../../calibration/schema';

function syntheticFactor(id: string): SpreadFactor {
  return { id, label: id, description: 'test', source: { name: 'test', mode: 'synthetic' }, defaultWeight: 1, influence: () => 1 };
}

describe('T15 calibration schema', () => {
  it('declares exactly 5 scalars: spreadScale + one weight per registered factor (wind/slope/fuel/moisture)', () => {
    expect(CALIBRATION_SCHEMA_V1.parameters).toHaveLength(5);
    expect(CALIBRATION_SCHEMA_V1.parameters.map((p) => p.id)).toEqual([
      'spreadScale', 'factorWeight:wind', 'factorWeight:slope', 'factorWeight:fuel', 'factorWeight:moisture',
    ]);
  });

  it('searches spreadScale log-scale within [0.5, 2], strictly inside completeProfile.ts\'s (0, 100] domain', () => {
    const spreadScale = findParameter(CALIBRATION_SCHEMA_V1, 'spreadScale');
    expect(spreadScale.scale).toBe('log');
    expect(spreadScale.bounds).toEqual({ min: 0.5, max: 2 });
    expect(spreadScale.default).toBe(1);
    // completeProfile.ts: `tuning.spreadScale <= 0 || tuning.spreadScale > 100` throws — calibration bounds sit strictly inside.
    expect(spreadScale.bounds.min).toBeGreaterThan(0);
    expect(spreadScale.bounds.max).toBeLessThanOrEqual(100);
  });

  it('bounds every factorWeight parameter to [0, 1], identical to FactorRegistry.setWeight\'s runtime clamp — proven behaviorally', () => {
    for (const parameter of CALIBRATION_SCHEMA_V1.parameters) {
      if (parameter.kind !== 'factorWeight') continue;
      expect(parameter.bounds).toEqual({ min: 0, max: 1 });
    }
    const registry = new FactorRegistry();
    registry.register(syntheticFactor('probe'));
    registry.setWeight('probe', 5.7);
    expect(registry.list()[0].weight).toBe(1);
    registry.setWeight('probe', -3.2);
    expect(registry.list()[0].weight).toBe(0);
    registry.setWeight('probe', 0.42);
    expect(registry.list()[0].weight).toBe(0.42);
  });

  it('records maxSpreadProb and every cited literature constant as fixed, with citations, never as a calibratable parameter', () => {
    expect(CALIBRATION_SCHEMA_V1.parameters.some((p) => p.id === 'maxSpreadProb')).toBe(false);
    const fixedIds = CALIBRATION_SCHEMA_V1.fixedConstants.map((entry) => entry.id);
    expect(fixedIds).toContain('maxSpreadProb');
    expect(fixedIds).toContain('rothermelSurfaceFireModel');
    expect(fixedIds).toContain('byramFlameLength');
    expect(fixedIds).toContain('vanWagnerCrownInitiation');
    expect(fixedIds).toContain('albiniEmberTransport');
    for (const entry of CALIBRATION_SCHEMA_V1.fixedConstants) expect(entry.citation.length).toBeGreaterThan(10);
  });

  it('clamps out-of-bounds proposals and reports whether clamping occurred', () => {
    const spreadScale = findParameter(CALIBRATION_SCHEMA_V1, 'spreadScale');
    expect(clampToParameterBounds(spreadScale, 10)).toEqual({ value: 2, clamped: true });
    expect(clampToParameterBounds(spreadScale, 0.1)).toEqual({ value: 0.5, clamped: true });
    expect(clampToParameterBounds(spreadScale, 1.3)).toEqual({ value: 1.3, clamped: false });
  });

  it('round-trips through strict canonical-JSON parsing (exactKeys pattern)', () => {
    const roundTripped = parseCalibrationSchema(JSON.parse(JSON.stringify(CALIBRATION_SCHEMA_V1)));
    expect(roundTripped).toEqual(CALIBRATION_SCHEMA_V1);
  });

  it('rejects a schema document with an unsupported field (exactKeys)', () => {
    const withExtra = { ...JSON.parse(JSON.stringify(CALIBRATION_SCHEMA_V1)), extra: true };
    expect(() => parseCalibrationSchema(withExtra)).toThrow(CalibrationSchemaError);
  });

  it('rejects a parameter whose default lies outside its own bounds', () => {
    const malformed = JSON.parse(JSON.stringify(CALIBRATION_SCHEMA_V1));
    malformed.parameters[0].default = 999;
    expect(() => parseCalibrationSchema(malformed)).toThrow(/within bounds/);
  });

  it('rejects a log-scale parameter with a non-positive lower bound', () => {
    const malformed = JSON.parse(JSON.stringify(CALIBRATION_SCHEMA_V1));
    malformed.parameters[0].bounds.min = 0;
    expect(() => parseCalibrationSchema(malformed)).toThrow(/positive/);
  });

  it('findParameter throws for an unknown id', () => {
    expect(() => findParameter(CALIBRATION_SCHEMA_V1, 'nope')).toThrow(CalibrationSchemaError);
  });
});
