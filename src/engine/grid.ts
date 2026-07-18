import type { BBox, DirEntry, GridConfig } from './types';

const M_PER_DEG_LAT = 111_320;

/** Build a bbox of `spanM` meters centered on (lat, lng). */
export function bboxFromCenter(lat: number, lng: number, spanM: number): BBox {
  const latSpan = spanM / M_PER_DEG_LAT;
  const lngSpan = spanM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return {
    west: lng - lngSpan / 2,
    east: lng + lngSpan / 2,
    south: lat - latSpan / 2,
    north: lat + latSpan / 2,
  };
}

/**
 * Derive a grid configuration from an arbitrary bbox (e.g. the current map
 * view). Cell size follows from the east-west extent; rows keep cells ~square.
 */
export function gridConfigFromBBox(bbox: BBox, seed: number, targetCols = 400): GridConfig {
  const midLat = (bbox.north + bbox.south) / 2;
  const lngSpanM = (bbox.east - bbox.west) * M_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  const latSpanM = (bbox.north - bbox.south) * M_PER_DEG_LAT;
  const cellSizeM = lngSpanM / targetCols;
  const rows = Math.min(480, Math.max(48, Math.round(latSpanM / cellSizeM)));
  return { rows, cols: targetCols, cellSizeM, bbox, seed };
}

/**
 * The simulation grid: flat typed arrays for cache-friendly, allocation-free
 * per-tick access. All layers are indexed by `row * cols + col`; row 0 is the
 * NORTH edge of the bbox.
 */
export class SimGrid {
  readonly rows: number;
  readonly cols: number;
  readonly size: number;
  readonly cellSizeM: number;
  readonly bbox: BBox;
  readonly seed: number;
  /** Simulation-RNG identity: `config.simSeed ?? config.seed` (see `GridConfig.simSeed`). */
  readonly simSeed: number;

  /** CellState per cell. */
  readonly state: Uint8Array;
  /** Fuel model id per cell (see FUEL_MODELS). */
  readonly fuel: Uint8Array;
  /** Elevation in meters. */
  readonly elevation: Float32Array;
  /** LF2024 EVT thematic code; -9999 means unavailable/nodata. */
  readonly evt: Int16Array;
  /** LF2022 canopy base height in metres; NaN means unavailable/nodata. */
  readonly canopyBaseHeightM: Float32Array;
  /** Last source-threshold classification and rejection reason per evaluated source. */
  readonly crownClassification: Uint8Array;
  readonly crownDiagnosticReason: Uint8Array;
  /** Frozen-frontier source and tick that produced the retained classification. */
  readonly crownSourceCell: Int32Array;
  readonly crownEvaluationTick: Int32Array;
  /** Last ignition mechanism: 0 none, 1 local, 2 ember, 3 both. */
  readonly ignitionAttribution: Uint8Array;
  /** Source cell for the last ember ignition; -1 when none. */
  readonly emberSourceCell: Int32Array;
  /** Source cell for the last local ignition; -1 when none. */
  readonly localSourceCell: Int32Array;
  /** Dead-fuel moisture, percent of oven-dry mass, by time-lag class. */
  readonly deadFuelMoisture1hPct: Float32Array;
  readonly deadFuelMoisture10hPct: Float32Array;
  readonly deadFuelMoisture100hPct: Float32Array;
  /** Remaining burn ticks while burning. */
  readonly burnTimer: Uint16Array;
  /** Tick at which the cell ignited (-1 = never). Used for rendering fire age. */
  readonly ignitionTick: Int32Array;
  /**
   * Head-fire (wind-aligned) Rothermel ROS, m/min, and Byram fireline
   * intensity, MW/m — written ONCE per cell at its first tick as a frozen-
   * frontier source (the exact Phase-2 values crown/ember diagnostics use;
   * see engine.ts). NaN means never evaluated as a source: either the cell
   * never ignited, or it ignited too late in the run for a source tick to
   * follow (final-tick edge case) — distinguishable from a real zero.
   */
  readonly headFireRosMPerMin: Float32Array;
  readonly firelineIntensityMWPerM: Float32Array;

  /** Precomputed geometry for the 8 neighbor directions. */
  readonly dirs: readonly DirEntry[];

  constructor(config: GridConfig) {
    this.rows = config.rows;
    this.cols = config.cols;
    this.size = config.rows * config.cols;
    this.cellSizeM = config.cellSizeM;
    this.bbox = config.bbox;
    this.seed = config.seed;
    this.simSeed = config.simSeed ?? config.seed;

    this.state = new Uint8Array(this.size);
    this.fuel = new Uint8Array(this.size);
    this.elevation = new Float32Array(this.size);
    this.deadFuelMoisture1hPct = new Float32Array(this.size);
    this.deadFuelMoisture10hPct = new Float32Array(this.size);
    this.deadFuelMoisture100hPct = new Float32Array(this.size);
    this.burnTimer = new Uint16Array(this.size);
    this.ignitionTick = new Int32Array(this.size).fill(-1);
    this.evt = new Int16Array(this.size).fill(-9999);
    this.canopyBaseHeightM = new Float32Array(this.size).fill(Number.NaN);
    this.crownClassification = new Uint8Array(this.size);
    this.crownDiagnosticReason = new Uint8Array(this.size);
    this.crownSourceCell = new Int32Array(this.size).fill(-1);
    this.crownEvaluationTick = new Int32Array(this.size).fill(-1);
    this.ignitionAttribution = new Uint8Array(this.size);
    this.emberSourceCell = new Int32Array(this.size).fill(-1);
    this.localSourceCell = new Int32Array(this.size).fill(-1);
    this.headFireRosMPerMin = new Float32Array(this.size).fill(Number.NaN);
    this.firelineIntensityMWPerM = new Float32Array(this.size).fill(Number.NaN);

    const dirs: DirEntry[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const len = Math.hypot(dr, dc);
        dirs.push({
          dr,
          dc,
          distM: len * config.cellSizeM,
          ue: dc / len,
          // Row 0 is north, so -dr points north.
          un: -dr / len,
        });
      }
    }
    this.dirs = dirs;
  }

  idx(row: number, col: number): number {
    return row * this.cols + col;
  }

  rowOf(idx: number): number {
    return (idx / this.cols) | 0;
  }

  colOf(idx: number): number {
    return idx % this.cols;
  }

  inBounds(row: number, col: number): boolean {
    return row >= 0 && row < this.rows && col >= 0 && col < this.cols;
  }

  /** Map a geographic coordinate to a cell, or null when outside the grid. */
  lngLatToCell(lng: number, lat: number): { row: number; col: number } | null {
    const { west, east, south, north } = this.bbox;
    if (lng < west || lng > east || lat < south || lat > north) return null;
    const col = Math.min(this.cols - 1, Math.floor(((lng - west) / (east - west)) * this.cols));
    const row = Math.min(this.rows - 1, Math.floor(((north - lat) / (north - south)) * this.rows));
    return { row, col };
  }

  /** Geographic center of a cell (flat `row * cols + col` index) — the inverse of `lngLatToCell`. */
  cellCenterLngLat(cell: number): { lng: number; lat: number } {
    const row = this.rowOf(cell);
    const col = this.colOf(cell);
    const { west, east, south, north } = this.bbox;
    return {
      lng: west + ((col + 0.5) / this.cols) * (east - west),
      lat: north - ((row + 0.5) / this.rows) * (north - south),
    };
  }
}
