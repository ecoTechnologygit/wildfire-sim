import { describe, expect, it } from 'vitest';
import { ignitionMarkersGeoJSON, quantileTicks, writeEnsembleRasterCell } from '../ensembleLayer';
import type { EnsembleAggregate } from '../../engine/ensemble/types';

function aggregate(overrides: Partial<EnsembleAggregate> = {}): EnsembleAggregate {
  return {
    memberCount: 10,
    supportThreshold: 1,
    cellCount: 3,
    probabilityCounts: Uint32Array.from([0, 5, 10]),
    arrivalP10Ticks: Int32Array.from([-1, 2, 1]),
    arrivalP50Ticks: Int32Array.from([-1, 5, 3]),
    arrivalP90Ticks: Int32Array.from([-1, 8, 6]),
    ...overrides,
  };
}

describe('ensemble probability layer compositor', () => {
  it('renders 0% probability as fully transparent (unburnable / never ignited)', () => {
    const output = new Uint8Array(4);
    writeEnsembleRasterCell(aggregate(), 0, 'probability', 'p50', 10, output);
    expect(output[3]).toBe(0);
  });

  it('renders certain ignition (100%) opaque red, and partial probability between', () => {
    const output = new Uint8Array(12);
    writeEnsembleRasterCell(aggregate(), 1, 'probability', 'p50', 10, output);
    writeEnsembleRasterCell(aggregate(), 2, 'probability', 'p50', 10, output);
    // cell 1: 5/10 = 50%, cell 2: 10/10 = 100% — alpha and green channel monotonic in P̂.
    expect(output[4 + 3]).toBeLessThan(output[8 + 3]); // alpha increases with probability
    expect(output[4 + 0]).toBe(255); // red channel pinned
    expect(output[8 + 1]).toBeLessThan(output[4 + 1]); // green fades toward certainty
  });
});

describe('ensemble arrival layer compositor', () => {
  it('masks never-ignited / below-support cells distinctly from any arrival color', () => {
    const output = new Uint8Array(4);
    writeEnsembleRasterCell(aggregate(), 0, 'arrival', 'p50', 10, output);
    // Masked color is a fixed neutral grey, distinct from the warm/cool arrival ramp.
    expect([output[0], output[1], output[2], output[3]]).toEqual([40, 44, 52, 70]);
  });

  it('colors defined quantiles by arrival time relative to the horizon, without masking', () => {
    const p10Output = new Uint8Array(8);
    const p90Output = new Uint8Array(8);
    writeEnsembleRasterCell(aggregate(), 1, 'arrival', 'p10', 10, p10Output);
    writeEnsembleRasterCell(aggregate(), 1, 'arrival', 'p90', 10, p90Output);
    expect(p10Output[7]).toBeGreaterThan(0);
    expect(p90Output[7]).toBeGreaterThan(0);
    // Later arrival (p90) skews warmer (higher red, lower blue) than earlier arrival (p10).
    expect(p90Output[4]).toBeGreaterThan(p10Output[4]);
    expect(p90Output[6]).toBeLessThan(p10Output[6]);
  });

  it('reads the requested quantile buffer', () => {
    const agg = aggregate();
    expect(quantileTicks(agg, 'p10')).toBe(agg.arrivalP10Ticks);
    expect(quantileTicks(agg, 'p50')).toBe(agg.arrivalP50Ticks);
    expect(quantileTicks(agg, 'p90')).toBe(agg.arrivalP90Ticks);
  });
});

describe('ensemble ignition marker geometry', () => {
  it('builds one Point feature per scenario ignition cell center', () => {
    const geojson = ignitionMarkersGeoJSON([{ lng: -121.6, lat: 39.76 }, { lng: -121.5, lat: 39.7 }]);
    expect(geojson.features).toHaveLength(2);
    expect(geojson.features[0]!.geometry).toEqual({ type: 'Point', coordinates: [-121.6, 39.76] });
  });

  it('builds an empty collection with no markers', () => {
    expect(ignitionMarkersGeoJSON([]).features).toHaveLength(0);
  });
});
