import { describe, expect, it } from 'vitest';
import { TerrainWindEnvironmentField, buildWindFieldSeries } from '../data/windField';
import { preparedWindFieldProvider } from '../data/windFieldProvider';
import { SimGrid } from '../grid';

describe('T11 solved field integration seams', () => {
  const mesh = { rows: 1, cols: 1, levels: 2, cellSizeM: 30, terrainM: new Float32Array([0]), levelFractions: [0, 1] };
  const series = buildWindFieldSeries(Array.from({ length: 25 }, (_, i) => ({ validTimeMs: i * 3_600_000, rows: 1, cols: 1, eastMps: new Float32Array([i]), northMps: new Float32Array([2]) })), mesh);
  it('adapts canonical 10 m E/N field to environment without bearing interpolation', () => {
    const field = new TerrainWindEnvironmentField({ bbox: { west: 0, south: 0, east: 1, north: 1 }, series }); field.resolveTick(30); const out = { windSpeedMps: 0, windFromDeg: 0, relHumidityPct: 0, airTempC: 0 }; field.sampleInto(.5, .5, out); expect(out.windSpeedMps).toBeCloseTo(Math.hypot(.5, 2)); expect(out.relHumidityPct).toBe(30); expect(() => field.resolveTick(1_441)).toThrow(/horizon/);
  });
  it('stages complete immutable provider provenance', () => {
    const provider = preparedWindFieldProvider({ series, rawArtifacts: [{ role: 'nbm-frame-0', contentType: 'application/grib2', sourceUrl: 'https://nomads.ncep.noaa.gov/', bytes: new ArrayBuffer(16) }] }); const grid = new SimGrid({ rows: 1, cols: 1, cellSizeM: 30, bbox: { west: 0, south: 0, east: 1, north: 1 }, seed: 1 }); provider.fill(grid); expect(provider.prepared?.()?.validTimesMs).toHaveLength(25); expect(provider.prepared?.()?.rawArtifacts).toHaveLength(1);
  });
});
