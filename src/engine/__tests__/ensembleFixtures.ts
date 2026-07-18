import { bboxFromCenter, gridConfigFromBBox } from '../grid';
import { ConstantEnvironmentField, DEFAULT_ENV, FBFM, REFERENCE_CELL_M } from '../types';
import { encodeNormalizedWeather } from '../data/weatherProfile';
import type { EnsembleScenario, EnsembleSnapshot } from '../ensemble/types';
import { horizonTicksFor } from '../ensemble/horizon';

/** Small, fast, deterministic snapshot fixture: uniform burnable GR2 fuel, flat elevation, benchmark moisture, manual wind. */
export function fixtureSnapshot(options: { size?: number; seed?: number; horizonMinutes?: number; windSpeedMps?: number } = {}): { snapshot: EnsembleSnapshot; scenario: EnsembleScenario } {
  const size = options.size ?? 12;
  const seed = options.seed ?? 7;
  const bbox = bboxFromCenter(39.76, -121.6, size * 60);
  const grid = gridConfigFromBBox(bbox, seed, size);
  const cellCount = grid.rows * grid.cols;
  const env = { ...DEFAULT_ENV, windSpeedMps: options.windSpeedMps ?? 6, windFromDeg: 240 };
  const field = new ConstantEnvironmentField(env);
  const weatherBytes = encodeNormalizedWeather(field, 'manual-environment', env);
  const minutesPerTick = grid.cellSizeM / REFERENCE_CELL_M;
  const horizonMinutes = options.horizonMinutes ?? 12 * minutesPerTick;
  const horizonTicks = horizonTicksFor(horizonMinutes, minutesPerTick);
  const snapshot: EnsembleSnapshot = {
    rows: grid.rows,
    cols: grid.cols,
    cellSizeM: grid.cellSizeM,
    bbox: grid.bbox,
    seed: grid.seed,
    minutesPerTick,
    spreadScale: 1,
    maxSpreadProb: 0.9,
    spottingEnabled: false,
    elevation: new Float32Array(cellCount).fill(500),
    fuel: new Uint8Array(cellCount).fill(FBFM.GR2),
    moisture1h: new Float32Array(cellCount).fill(6),
    moisture10h: new Float32Array(cellCount).fill(7),
    moisture100h: new Float32Array(cellCount).fill(8),
    evt: new Int16Array(cellCount).fill(-9999),
    weatherBytes,
    weatherProviderId: 'manual-environment',
    env,
  };
  const center = grid.cols * ((grid.rows >> 1)) + (grid.cols >> 1);
  const scenario: EnsembleScenario = { ignitionCells: [center], horizonMinutes, horizonTicks };
  return { snapshot, scenario };
}
