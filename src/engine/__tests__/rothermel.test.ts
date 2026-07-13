import { describe, expect, it } from 'vitest';
import { rothermelSpreadRateMPerMin } from '../rothermel';
import { FBFM } from '../types';

/**
 * Reference vectors were independently generated with Pyretechnics 2026.5.15
 * (`pyretechnics.surface_fire`), which traces to Rothermel 1972 INT-115 with
 * Albini 1976 FIREMOD corrections. Inputs and raw outputs are committed in
 * `.omp/line/runs/T5/reference-vectors.{py,json}`. Relative tolerance is 0.5%
 * for flat/wind and 2% for slope vectors (Pyretechnics projects into the 3-D
 * slope plane; the grid exposes a horizontal direction).
 */
const VECTORS = {
  tl3Flat: 0.0642189010977745,
  gr2Flat: 0.20586347579956055,
  tl3WindEast: 0.5124584436416626,
  tl3SlopeNorth: 0.15501751005649567,
  tl3Combined: 0.521562397480011,
  tl3Extinction: 3.295825380973429e-17,
} as const;

function ros(
  fuel: number,
  oneHourPct = 6,
  tenHourPct = 7,
  hundredHourPct = 8,
  windMps = 0,
  windE = 0,
  windN = 1,
  slope = 0,
  slopeE = 0,
  slopeN = 1,
  spreadE = 0,
  spreadN = 1,
): number {
  return rothermelSpreadRateMPerMin(
    fuel, oneHourPct, tenHourPct, hundredHourPct,
    windMps, windE, windN, slope, slopeE, slopeN, spreadE, spreadN,
  );
}

function expectRelative(actual: number, expected: number, relativeTolerance: number): void {
  expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(relativeTolerance);
}

describe('Rothermel numerical vectors', () => {
  it('matches no-wind/no-slope reference ROS for timber litter TL3', () => {
    expectRelative(ros(FBFM.TL3), VECTORS.tl3Flat, 0.005);
  });

  it('matches a second representative fuel model (dynamic grass GR2)', () => {
    expectRelative(ros(FBFM.GR2), VECTORS.gr2Flat, 0.005);
  });

  it('matches wind-only TL3 at 2 m/s downwind', () => {
    expectRelative(ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0, 0, 1, 1, 0), VECTORS.tl3WindEast, 0.005);
  });

  it('matches slope-only TL3 at 30% grade upslope', () => {
    expectRelative(ros(FBFM.TL3, 6, 7, 8, 0, 0, 1, 0.3, 0, 1, 0, 1), VECTORS.tl3SlopeNorth, 0.02);
  });

  it('matches combined east wind and north slope in the reference maximum direction', () => {
    const horizontalLength = Math.hypot(0.9800938963890076, 0.1901618391275406);
    const spreadE = 0.9800938963890076 / horizontalLength;
    const spreadN = 0.1901618391275406 / horizontalLength;
    expectRelative(ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0.3, 0, 1, spreadE, spreadN), VECTORS.tl3Combined, 0.02);
  });
});

describe('Rothermel boundaries and directional projection', () => {
  it('is exactly isotropic at zero wind and zero slope', () => {
    const east = ros(FBFM.TL3, 6, 7, 8, 0, 1, 0, 0, 0, 1, 1, 0);
    const west = ros(FBFM.TL3, 6, 7, 8, 0, 1, 0, 0, 0, 1, -1, 0);
    expect(east).toBeCloseTo(west, 12);
  });

  it('is symmetric across the wind axis and orders head, flank, and backing ROS', () => {
    const head = ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0, 0, 1, 1, 0);
    const northFlank = ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0, 0, 1, 0, 1);
    const southFlank = ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0, 0, 1, 0, -1);
    const backing = ros(FBFM.TL3, 6, 7, 8, 2, 1, 0, 0, 0, 1, -1, 0);
    expect(northFlank).toBeCloseTo(southFlank, 12);
    expect(head).toBeGreaterThan(northFlank);
    expect(northFlank).toBeGreaterThan(backing);
  });

  it('crosses the TL3 20% dead-moisture extinction boundary without clamping below it', () => {
    expect(ros(FBFM.TL3, 19.99, 19.99, 19.99)).toBeGreaterThan(0);
    expect(Math.abs(ros(FBFM.TL3, 20, 20, 20) - VECTORS.tl3Extinction)).toBeLessThan(1e-12);
    expect(ros(FBFM.TL3, 20.01, 20.01, 20.01)).toBe(0);
  });

  it('returns zero for nonburnable and unsupported fuel codes', () => {
    expect(ros(FBFM.NB8)).toBe(0);
    expect(ros(42)).toBe(0);
  });
});

describe('typed dead-fuel moisture weighting', () => {
  it('lets each TL3 time-lag class independently affect ROS', () => {
    const baseline = ros(FBFM.TL3);
    expect(ros(FBFM.TL3, 15, 7, 8)).toBeLessThan(baseline);
    expect(ros(FBFM.TL3, 6, 15, 8)).toBeLessThan(baseline);
    expect(ros(FBFM.TL3, 6, 7, 15)).toBeLessThan(baseline);
  });

  it('preserves fuel-model weighting rather than using a generic average', () => {
    const tl3TenHourPenalty = ros(FBFM.TL3) - ros(FBFM.TL3, 6, 15, 8);
    const gr2TenHourPenalty = ros(FBFM.GR2) - ros(FBFM.GR2, 6, 15, 8);
    expect(tl3TenHourPenalty).toBeGreaterThan(0);
    expect(gr2TenHourPenalty).toBe(0);
  });
});
