import type { Feature, FeatureCollection } from 'geojson';
import { VIRIDIS_LUT, elevationLutIndex, viridisCss } from './elevationLayer';
import { flameLengthM, BYRAM_1959_FLAME_LENGTH_CITATION } from '../engine/rothermel';
import { byramIntensityKWPerM } from '../engine/crown';
import { ROS_CLASS_M_PER_MIN } from '../engine/types';
import type { SimulationEngine } from '../engine/engine';
import { canonicalJson } from '../engine/data/runManifest';

/**
 * FIRE OUTPUTS quantities (T14): two persisted per-cell stores
 * (`SimGrid.headFireRosMPerMin`, `SimGrid.firelineIntensityMWPerM`) plus
 * three values derived at render/export time. No engine involvement — every
 * function here only reads already-persisted/derived arrays.
 */
export type FireOutputQuantity = 'arrival' | 'intensity' | 'flameLength' | 'ros' | 'duration';

export interface FireOutputDescriptor {
  readonly value: FireOutputQuantity;
  /** GeoJSON export property name. */
  readonly property: string;
  readonly label: string;
  readonly unit: string;
  readonly formula: string;
}

export const FIRE_OUTPUT_QUANTITIES: readonly FireOutputDescriptor[] = [
  { value: 'arrival', property: 'arrivalMin', label: 'ARRIVAL TIME', unit: 'min', formula: 'ignitionTick × minutesPerTick' },
  { value: 'intensity', property: 'intensityKWPerM', label: 'FIRELINE INTENSITY', unit: 'kW/m', formula: 'Byram (1959) I = H·w·R · Rothermel (1972) head-fire ROS, first source tick' },
  { value: 'flameLength', property: 'flameLengthM', label: 'FLAME LENGTH', unit: 'm', formula: BYRAM_1959_FLAME_LENGTH_CITATION },
  { value: 'ros', property: 'headRosMPerMin', label: 'HEAD-FIRE ROS', unit: 'm/min', formula: 'Rothermel (1972) wind-aligned head-fire spread rate, first source tick' },
  { value: 'duration', property: 'durationMin', label: 'BURN DURATION', unit: 'min', formula: 'burnTicksFor(fuel) × minutesPerTick — residence calibration (engine.ts), not a physical burnout model' },
] as const;

/** Visualization-only ramp ceilings; exact values are always available via hover/export regardless of these bounds (values beyond the ceiling clip to the top ramp color, like the moisture legend). */
const INTENSITY_DOMAIN_MAX_KW_PER_M = 3_500; // NWCG Fireline Handbook (PMS 410-1) highest tabulated class, ~1,000 Btu ft⁻¹ s⁻¹ ≈ 3,461 kW/m.
const ROS_DOMAIN_MAX_M_PER_MIN = Math.ceil(ROS_CLASS_M_PER_MIN.EX); // Scott & Burgan "extreme" spread-rate class ceiling (types.ts).
const DURATION_DOMAIN_MAX_MIN = 60;
const FLAME_LENGTH_DOMAIN_MAX_M = flameLengthM(INTENSITY_DOMAIN_MAX_KW_PER_M);

/** Exact per-cell value for one quantity. NaN is explicit no-data (never ignited, or ignited but not yet evaluated as a source). */
export function fireOutputValue(engine: SimulationEngine, index: number, quantity: FireOutputQuantity): number {
  const grid = engine.grid;
  const ignitionTick = grid.ignitionTick[index];
  if (ignitionTick === -1) return Number.NaN;
  switch (quantity) {
    case 'arrival':
      return ignitionTick * engine.tuning.minutesPerTick;
    case 'intensity':
      return byramIntensityKWPerM(grid.firelineIntensityMWPerM[index]);
    case 'flameLength':
      return flameLengthM(byramIntensityKWPerM(grid.firelineIntensityMWPerM[index]));
    case 'ros':
      return grid.headFireRosMPerMin[index];
    case 'duration':
      return engine.burnTicksFor(grid.fuel[index]) * engine.tuning.minutesPerTick;
    default:
      return Number.NaN;
  }
}

/** All five exact values for one cell, keyed by quantity — the hover-readout and export contract. */
export function fireOutputValuesAt(engine: SimulationEngine, index: number): Record<FireOutputQuantity, number> {
  return {
    arrival: fireOutputValue(engine, index, 'arrival'),
    intensity: fireOutputValue(engine, index, 'intensity'),
    flameLength: fireOutputValue(engine, index, 'flameLength'),
    ros: fireOutputValue(engine, index, 'ros'),
    duration: fireOutputValue(engine, index, 'duration'),
  };
}

function domainMaxFor(quantity: FireOutputQuantity, nowMinutes: number): number {
  switch (quantity) {
    case 'arrival':
      return Math.max(nowMinutes, 1);
    case 'intensity':
      return INTENSITY_DOMAIN_MAX_KW_PER_M;
    case 'flameLength':
      return FLAME_LENGTH_DOMAIN_MAX_M;
    case 'ros':
      return ROS_DOMAIN_MAX_M_PER_MIN;
    case 'duration':
      return DURATION_DOMAIN_MAX_MIN;
    default:
      return 1;
  }
}

/** Allocation-free CPU composition: no-data is fully transparent, distinct from any ramp color. Reuses the elevation Viridis LUT. */
export function writeFireOutputsColor(engine: SimulationEngine, index: number, quantity: FireOutputQuantity, output: Uint8Array): void {
  const offset = index * 4;
  const value = fireOutputValue(engine, index, quantity);
  if (!Number.isFinite(value)) {
    output[offset + 3] = 0;
    return;
  }
  const nowMinutes = engine.tick * engine.tuning.minutesPerTick;
  const lut = elevationLutIndex(value, 0, domainMaxFor(quantity, nowMinutes)) * 3;
  output[offset] = VIRIDIS_LUT[lut];
  output[offset + 1] = VIRIDIS_LUT[lut + 1];
  output[offset + 2] = VIRIDIS_LUT[lut + 2];
  output[offset + 3] = 225;
}

export interface FireOutputLegendTick {
  readonly value: number;
  readonly label: string;
  readonly color: string;
}

/**
 * Five ramp ticks (min → max) for the Legend, matching `elevationLegendTicks`'s
 * shape. `nowMinutes` (elapsed sim time, `stats.tick * minutesPerTick`) is the
 * only live input the arrival ramp needs — no engine reference required.
 */
export function fireOutputLegendTicks(quantity: FireOutputQuantity, nowMinutes: number): readonly FireOutputLegendTick[] {
  const max = domainMaxFor(quantity, nowMinutes);
  return Array.from({ length: 5 }, (_, i) => {
    const value = (max * i) / 4;
    return { value, label: value.toFixed(value < 10 ? 2 : 0), color: viridisCss((i * 255) / 4) };
  });
}

/**
 * Deterministic GeoJSON FeatureCollection of burned-cell CENTER POINTS
 * (cells with `ignitionTick !== -1`, per T14's decided export contract).
 * Coordinates are WGS84 [lng, lat]. A NaN quantity is an OMITTED property,
 * not a serialized `null`/`NaN` — GeoJSON has no NaN literal.
 */
export function fireOutputsFeatureCollection(engine: SimulationEngine): FeatureCollection {
  const grid = engine.grid;
  const features: Feature[] = [];
  for (let index = 0; index < grid.size; index++) {
    if (grid.ignitionTick[index] === -1) continue;
    const { lng, lat } = grid.cellCenterLngLat(index);
    const properties: Record<string, number> = {};
    for (const descriptor of FIRE_OUTPUT_QUANTITIES) {
      const value = fireOutputValue(engine, index, descriptor.value);
      if (Number.isFinite(value)) properties[descriptor.property] = value;
    }
    features.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lng, lat] } });
  }
  return { type: 'FeatureCollection', features };
}

/** Canonical (sorted-key, no whitespace) serialization — byte-identical across repeat exports of the same run. */
export function canonicalFireOutputsGeoJSON(engine: SimulationEngine): string {
  return canonicalJson(fireOutputsFeatureCollection(engine));
}
