import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../../engine/engine';
import { benchmarkDeadFuelMoisture, uniformElevation, uniformFuel } from '../../engine/data/synthetic';
import { ConstantEnvironmentField, DEFAULT_ENV, FBFM } from '../../engine/types';
import {
  FIRE_OUTPUT_QUANTITIES,
  canonicalFireOutputsGeoJSON,
  fireOutputLegendTicks,
  fireOutputValue,
  fireOutputValuesAt,
  fireOutputsFeatureCollection,
  writeFireOutputsColor,
} from '../fireOutputsLayer';

function engine(): SimulationEngine {
  return new SimulationEngine({
    grid: { rows: 4, cols: 4, cellSizeM: 30, seed: 1, bbox: { west: -121, east: -120, south: 39, north: 40 } },
    providers: { elevation: uniformElevation(), fuel: uniformFuel(FBFM.GR2), deadFuelMoisture: benchmarkDeadFuelMoisture },
    factors: [],
    environmentField: new ConstantEnvironmentField({ ...DEFAULT_ENV, windSpeedMps: 4, windFromDeg: 270 }),
  });
}

describe('fireOutputValue', () => {
  it('is NaN for a never-ignited cell across every quantity', () => {
    const sim = engine();
    for (const quantity of FIRE_OUTPUT_QUANTITIES) expect(Number.isNaN(fireOutputValue(sim, 0, quantity.value))).toBe(true);
  });

  it('defines arrival and duration immediately on ignition, but leaves intensity/ROS/flameLength NaN until the first source tick', () => {
    const sim = engine();
    expect(sim.ignite(1, 1)).toBe(true);
    const idx = sim.grid.idx(1, 1);
    expect(fireOutputValue(sim, idx, 'arrival')).toBe(0);
    expect(fireOutputValue(sim, idx, 'duration')).toBeGreaterThan(0);
    expect(Number.isNaN(fireOutputValue(sim, idx, 'intensity'))).toBe(true);
    expect(Number.isNaN(fireOutputValue(sim, idx, 'ros'))).toBe(true);
    expect(Number.isNaN(fireOutputValue(sim, idx, 'flameLength'))).toBe(true);

    sim.step();
    expect(fireOutputValue(sim, idx, 'intensity')).toBeGreaterThan(0);
    expect(fireOutputValue(sim, idx, 'ros')).toBeGreaterThan(0);
    expect(fireOutputValue(sim, idx, 'flameLength')).toBeGreaterThan(0);
  });

  it('flameLength derives from the persisted intensity through the cited Byram relation', () => {
    const sim = engine();
    sim.ignite(1, 1);
    sim.step();
    const idx = sim.grid.idx(1, 1);
    const intensity = fireOutputValue(sim, idx, 'intensity');
    const flameLength = fireOutputValue(sim, idx, 'flameLength');
    expect(flameLength).toBeCloseTo(0.0775 * Math.pow(intensity, 0.46), 10);
  });
});

describe('fireOutputValuesAt', () => {
  it('returns all five quantities keyed by name for the hover/export contract', () => {
    const sim = engine();
    sim.ignite(1, 1);
    sim.step();
    const idx = sim.grid.idx(1, 1);
    const values = fireOutputValuesAt(sim, idx);
    expect(Object.keys(values).sort()).toEqual(['arrival', 'duration', 'flameLength', 'intensity', 'ros'].sort());
    expect(values.arrival).toBe(fireOutputValue(sim, idx, 'arrival'));
    expect(values.ros).toBe(fireOutputValue(sim, idx, 'ros'));
  });
});

describe('writeFireOutputsColor', () => {
  it('is fully transparent (alpha 0) for no-data, distinct from any ramp color', () => {
    const sim = engine();
    const pixels = new Uint8Array(4);
    writeFireOutputsColor(sim, 0, 'arrival', pixels);
    expect(pixels[3]).toBe(0);
  });

  it('is opaque with a ramp color for a defined value', () => {
    const sim = engine();
    sim.ignite(1, 1);
    const idx = sim.grid.idx(1, 1);
    const pixels = new Uint8Array(sim.grid.size * 4);
    writeFireOutputsColor(sim, idx, 'arrival', pixels);
    expect(pixels[idx * 4 + 3]).toBe(225);
  });
});

describe('fireOutputLegendTicks', () => {
  it('produces five strictly increasing ticks from zero to the domain ceiling', () => {
    const ticks = fireOutputLegendTicks('ros', 10);
    expect(ticks).toHaveLength(5);
    expect(ticks[0].value).toBe(0);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i].value).toBeGreaterThan(ticks[i - 1].value);
  });

  it('uses elapsed sim minutes as the arrival domain ceiling', () => {
    const ticks = fireOutputLegendTicks('arrival', 40);
    expect(ticks.at(-1)!.value).toBe(40);
  });
});

describe('GeoJSON export (T14 decided contract)', () => {
  it('includes only ignited (burned-or-burning) cell center points, WGS84 [lng, lat]', () => {
    const sim = engine();
    sim.ignite(1, 1);
    sim.step();
    const fc = fireOutputsFeatureCollection(sim);
    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(1);
    const [feature] = fc.features;
    expect(feature.geometry.type).toBe('Point');
    if (feature.geometry.type !== 'Point') throw new Error('expected a Point geometry');
    const [lng, lat] = feature.geometry.coordinates;
    expect(lng).toBeGreaterThanOrEqual(sim.grid.bbox.west);
    expect(lng).toBeLessThanOrEqual(sim.grid.bbox.east);
    expect(lat).toBeGreaterThanOrEqual(sim.grid.bbox.south);
    expect(lat).toBeLessThanOrEqual(sim.grid.bbox.north);
  });

  it('omits NaN properties (final-tick edge) rather than serializing null/NaN', () => {
    const sim = engine();
    sim.ignite(1, 1); // never stepped: intensity/ros/flameLength stay NaN; arrival+duration are defined
    const fc = fireOutputsFeatureCollection(sim);
    expect(fc.features).toHaveLength(1);
    const props = fc.features[0].properties ?? {};
    expect(props).toHaveProperty('arrivalMin');
    expect(props).toHaveProperty('durationMin');
    expect(props).not.toHaveProperty('intensityKWPerM');
    expect(props).not.toHaveProperty('headRosMPerMin');
    expect(props).not.toHaveProperty('flameLengthM');
  });

  it('is byte-identical across repeat exports of the same run and parses as valid JSON', () => {
    const sim = engine();
    sim.ignite(1, 1);
    sim.ignite(2, 2);
    sim.step();
    const a = canonicalFireOutputsGeoJSON(sim);
    const b = canonicalFireOutputsGeoJSON(sim);
    expect(a).toBe(b);
    expect(() => JSON.parse(a)).not.toThrow();
  });

  it('excludes never-ignited cells entirely', () => {
    const sim = engine();
    sim.ignite(1, 1);
    const fc = fireOutputsFeatureCollection(sim);
    expect(fc.features).toHaveLength(1);
    expect(sim.grid.size).toBeGreaterThan(1);
  });
});
