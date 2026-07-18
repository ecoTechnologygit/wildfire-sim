import { describe, expect, it } from 'vitest';
import { horizonPresetAvailability, horizonTicksFor, weatherCoverageMinutes, HORIZON_PRESET_MINUTES } from '../ensemble/horizon';
import { buildWindFieldSeries, TerrainWindEnvironmentField } from '../data/windField';
import { ConstantEnvironmentField, DEFAULT_ENV } from '../types';
import { runEnsembleMember } from '../ensemble/member';
import { fixtureSnapshot } from './ensembleFixtures';

function hourlySeries(hours: number) {
  const mesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1] };
  return buildWindFieldSeries(
    Array.from({ length: hours }, (_, i) => ({ validTimeMs: i * 3_600_000, rows: 1, cols: 1, eastMps: new Float32Array([1]), northMps: new Float32Array([2]) })),
    mesh,
  );
}

describe('T12 horizon determinism', () => {
  it('horizonTicks = ceil(horizonMinutes / minutesPerTick), computed once', () => {
    expect(horizonTicksFor(360, 1)).toBe(360);
    expect(horizonTicksFor(361, 1.6)).toBe(Math.ceil(361 / 1.6));
    expect(horizonTicksFor(1, 0.9)).toBe(Math.ceil(1 / 0.9));
  });

  it('rejects non-positive horizon or tick durations', () => {
    expect(() => horizonTicksFor(0, 1)).toThrow(/positive/);
    expect(() => horizonTicksFor(60, 0)).toThrow(/positive/);
    expect(() => horizonTicksFor(-5, 1)).toThrow(/positive/);
  });
});

describe('T12 horizon validation (setup-time coverage gate)', () => {
  it('a manual/constant field reports unbounded coverage — every preset stays enabled', () => {
    const field = new ConstantEnvironmentField(DEFAULT_ENV);
    expect(weatherCoverageMinutes(field)).toBeNull();
    const availability = horizonPresetAvailability(weatherCoverageMinutes(field));
    expect(availability.every((p) => p.available)).toBe(true);
  });

  it('a solved terrain-wind field with 25 hourly frames (24h coverage) disables presets beyond coverage with a reason', () => {
    const series = hourlySeries(25); // 0h..24h
    const field = new TerrainWindEnvironmentField({ bbox: { west: 0, south: 0, east: 1, north: 1 }, series });
    const coverage = weatherCoverageMinutes(field);
    expect(coverage).toBeCloseTo(24 * 60, 5);
    const availability = horizonPresetAvailability(coverage);
    expect(availability.find((p) => p.minutes === 1_440)!.available).toBe(true); // exactly at coverage
    // Every preset in HORIZON_PRESET_MINUTES is <= 24h, so none should be
    // disabled for a full 25-frame series — assert the boundary case instead
    // with a shorter series.
    expect(availability).toHaveLength(HORIZON_PRESET_MINUTES.length);
  });

  it('a shorter solved terrain-wind coverage disables the presets beyond it, with a concrete reason', () => {
    const series = hourlySeries(7); // 0h..6h coverage
    const field = new TerrainWindEnvironmentField({ bbox: { west: 0, south: 0, east: 1, north: 1 }, series });
    const coverage = weatherCoverageMinutes(field);
    expect(coverage).toBeCloseTo(6 * 60, 5);
    const availability = horizonPresetAvailability(coverage);
    const byMinutes = new Map(availability.map((p) => [p.minutes, p]));
    expect(byMinutes.get(60)!.available).toBe(true);
    expect(byMinutes.get(180)!.available).toBe(true);
    expect(byMinutes.get(360)!.available).toBe(true);
    expect(byMinutes.get(720)!.available).toBe(false);
    expect(byMinutes.get(720)!.reason).toMatch(/coverage/);
    expect(byMinutes.get(1_440)!.available).toBe(false);
    expect(byMinutes.get(1_440)!.reason).toMatch(/coverage/);
  });

  it('a member run within the disabled-preset horizon never surfaces the environment-field horizon throw', async () => {
    // The whole point of setup-time rejection: a worker must never call
    // resolveTick() past coverage. Prove the inverse holds too — a horizon
    // *within* coverage runs clean, with no thrown "horizon" error.
    const { snapshot, scenario } = fixtureSnapshot({ horizonMinutes: 5 });
    await expect(runEnsembleMember(snapshot, scenario, 1)).resolves.toBeDefined();
  });
});
