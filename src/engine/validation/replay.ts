import { SimulationEngine } from '../engine';
import { CellState, ConstantEnvironmentField, DEFAULT_ENV, REFERENCE_CELL_M, type EnvironmentState } from '../types';
import type { LayerProvider } from '../data/providers';
import type { BurnedRaster, HeadlessReplayOptions } from './types';

export interface PinnedEngineInputs {
  elevationM: Float32Array;
  fuelModel: Uint8Array;
  moisture1hPct: Float32Array;
  moisture10hPct: Float32Array;
  moisture100hPct: Float32Array;
  environment: EnvironmentState;
}

export interface HeadlessReplayResult {
  snapshots: readonly { timestampMs: number; raster: BurnedRaster }[];
  arrivalMs: readonly (number | null)[];
}

function pinnedProvider(id: string, fill: (grid: SimulationEngine['grid']) => void): LayerProvider {
  return { id, source: { name: `Pinned offline replay input: ${id}`, mode: 'replay' }, fill };
}

function copyLayer(source: ArrayLike<number>, target: ArrayLike<number> & { set(values: ArrayLike<number>): void }, label: string): void {
  if (source.length !== target.length) throw new Error(`${label} input length differs from replay grid`);
  target.set(source);
}

function burnedRaster(engine: SimulationEngine): BurnedRaster {
  const cells = new Uint8Array(engine.grid.size);
  for (let index = 0; index < cells.length; index++) {
    cells[index] = engine.grid.state[index] === CellState.Fuel ? 0 : 1;
  }
  return { rows: engine.grid.rows, cols: engine.grid.cols, cells };
}

/**
 * Runs the production `SimulationEngine` headlessly from immutable arrays. The
 * harness contains no spread logic: all propagation remains engine-owned.
 */
export async function runHeadlessReplay(
  options: HeadlessReplayOptions,
  inputs: PinnedEngineInputs,
): Promise<HeadlessReplayResult> {
  if (options.snapshotTimesMs.length === 0) throw new Error('replay requires at least one snapshot time');
  const tickMinutes = options.tuning?.minutesPerTick ?? options.grid.cellSizeM / REFERENCE_CELL_M;
  if (!Number.isFinite(tickMinutes) || tickMinutes <= 0) throw new Error('replay tick cadence must be positive');
  const engine = new SimulationEngine({
    grid: options.grid,
    tuning: { ...options.tuning, minutesPerTick: tickMinutes },
    environmentField: new ConstantEnvironmentField(inputs.environment),
    factors: [],
    spottingEnabled: false,
    providers: {
      elevation: pinnedProvider('replay-elevation', (grid) => copyLayer(inputs.elevationM, grid.elevation, 'elevation')),
      fuel: pinnedProvider('replay-fuel', (grid) => copyLayer(inputs.fuelModel, grid.fuel, 'fuel')),
      deadFuelMoisture: pinnedProvider('replay-moisture', (grid) => {
        copyLayer(inputs.moisture1hPct, grid.deadFuelMoisture1hPct, '1h moisture');
        copyLayer(inputs.moisture10hPct, grid.deadFuelMoisture10hPct, '10h moisture');
        copyLayer(inputs.moisture100hPct, grid.deadFuelMoisture100hPct, '100h moisture');
      }),
    },
  });
  await engine.ready;
  if (!engine.ignite(options.ignition.row, options.ignition.col)) throw new Error('pinned replay ignition is not burnable');

  const snapshots: { timestampMs: number; raster: BurnedRaster }[] = [];
  let previousTime = -Infinity;
  for (const timestampMs of options.snapshotTimesMs) {
    if (!Number.isFinite(timestampMs) || timestampMs <= previousTime) throw new Error('replay snapshot times must be strictly increasing');
    previousTime = timestampMs;
    const ticks = (timestampMs - options.startedAtMs) / (tickMinutes * 60_000);
    if (!Number.isInteger(ticks) || ticks < engine.tick) throw new Error('snapshot time must align to the manifest tick cadence');
    while (engine.tick < ticks) engine.step();
    snapshots.push({ timestampMs, raster: burnedRaster(engine) });
  }

  const arrivalMs: (number | null)[] = new Array(engine.grid.size);
  for (let index = 0; index < engine.grid.size; index++) {
    const tick = engine.grid.ignitionTick[index];
    arrivalMs[index] = tick < 0 ? null : options.startedAtMs + tick * tickMinutes * 60_000;
  }
  return { snapshots, arrivalMs };
}

export const DEFAULT_REPLAY_ENVIRONMENT: EnvironmentState = { ...DEFAULT_ENV };
