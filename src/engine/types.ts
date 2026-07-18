/**
 * Core domain types for the wildfire spread simulation framework.
 *
 * The engine is a probabilistic cellular automaton over a geographic grid.
 * Every tick, each BURNING cell attempts to ignite its 8 neighbors with
 *
 *   p = baseSpreadProb * Π_i  influence_i(from, to)^weight_i
 *
 * where each `influence_i` comes from a registered {@link SpreadFactor}.
 * Factors are the extension point of the framework: wind, slope, fuel,
 * moisture ship by default, and new ones (fire history, WUI proximity,
 * live FIRMS detections, ...) plug in without touching the engine.
 */

/** Geographic bounding box, WGS84 degrees. */
export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface GridConfig {
  rows: number;
  cols: number;
  /** Approximate meters per cell edge (cells are ~square by construction). */
  cellSizeM: number;
  bbox: BBox;
  /** Seed for terrain generation (and the simulation RNG stream when `simSeed` is absent). */
  seed: number;
  /**
   * Optional identity split: when present, overrides `seed` for every
   * simulation-RNG-derived stream (sequential local proposals and
   * counter-based ember addressing) while terrain generation always keys
   * off `seed`. Additive — omitting it reproduces today's single-seed
   * streams bit-for-bit. Lets an ensemble member vary its randomness
   * without perturbing the shared terrain/input identity.
   */
  simSeed?: number;
}

export const CellState = {
  /** Unburned, potentially burnable vegetation (or unburnable ground). */
  Fuel: 0,
  Burning: 1,
  Burned: 2,
} as const;
export type CellState = (typeof CellState)[keyof typeof CellState];

/**
 * ── Fuel classification: Scott & Burgan FBFM40 ─────────────────────────────
 *
 * Cells carry the LANDFIRE FBFM40 raster code directly (91–204, fits Uint8):
 * NB 91–93/98–99, GR 101–109, GS 121–124, SH 141–149, TU 161–165,
 * TL 181–189, SB 201–204. Display labels and residence heuristics live here.
 * Physical spread uses Scott & Burgan fuel-bed parameters in `rothermel.ts`;
 * the coarse ROS classes are retained only as UI/catalog metadata and
 * calibration, never as a production spread-rate path.
 */
export type FuelGroup =
  | 'grass'
  | 'grass_shrub'
  | 'shrub'
  | 'timber_understory'
  | 'timber_litter'
  | 'slash'
  | 'water'
  | 'developed'
  | 'barren'
  | 'agriculture'
  | 'snow';

export interface FuelModel {
  /** FBFM40 raster code (LANDFIRE pixel value). */
  code: number;
  key: string;
  label: string;
  group: FuelGroup;
  /** Hard gate: unburnable cells never ignite, regardless of factor weights. */
  burnable: boolean;
  /** Coarse benchmark ROS metadata, m/min; not used to calculate spread. */
  rosMPerMin: number;
  /** Flaming residence time in minutes (heuristic per carrier type). */
  residenceMin: number;
}

/** S&B spread-rate classes, ch/h midpoints → m/min (1 chain = 20.117 m). */
export const ROS_CLASS_M_PER_MIN = {
  VL: 0.34, // 0–2 ch/h
  L: 1.17, // 2–5
  M: 4.19, // 5–20
  H: 11.73, // 20–50
  VH: 33.53, // 50–150
  EX: 58.67, // 150+
} as const;

const R = ROS_CLASS_M_PER_MIN;

function fm(
  code: number,
  key: string,
  label: string,
  group: FuelGroup,
  rosMPerMin: number,
  residenceMin: number,
): FuelModel {
  return { code, key, label, group, burnable: rosMPerMin > 0, rosMPerMin, residenceMin };
}

/** ROS classes per model from Scott & Burgan 2005 via the NWCG FBFM40 reference guide. */
export const FUEL_MODELS: readonly FuelModel[] = [
  // Non-burnable
  fm(91, 'NB1', 'Urban / developed', 'developed', 0, 0),
  fm(92, 'NB2', 'Snow / ice', 'snow', 0, 0),
  fm(93, 'NB3', 'Agriculture', 'agriculture', 0, 0),
  fm(98, 'NB8', 'Open water', 'water', 0, 0),
  fm(99, 'NB9', 'Barren / rock', 'barren', 0, 0),
  // Grass (GR) — residence is cell-scale (front traversal + flaming), not point flaming time.
  fm(101, 'GR1', 'Short sparse dry grass', 'grass', R.M, 2),
  fm(102, 'GR2', 'Low load dry grass', 'grass', R.H, 2),
  fm(103, 'GR3', 'Low load coarse humid grass', 'grass', R.VH, 2),
  fm(104, 'GR4', 'Moderate load dry grass', 'grass', R.VH, 2),
  fm(105, 'GR5', 'Low load humid grass', 'grass', R.VH, 2),
  fm(106, 'GR6', 'Moderate load humid grass', 'grass', R.EX, 2),
  fm(107, 'GR7', 'High load dry grass', 'grass', R.VH, 2),
  fm(108, 'GR8', 'High load coarse humid grass', 'grass', R.VH, 2.5),
  fm(109, 'GR9', 'Very high load humid grass', 'grass', R.EX, 2.5),
  // Grass-shrub (GS)
  fm(121, 'GS1', 'Low load grass-shrub', 'grass_shrub', R.M, 2),
  fm(122, 'GS2', 'Moderate load grass-shrub', 'grass_shrub', R.H, 2),
  fm(123, 'GS3', 'Moderate load humid grass-shrub', 'grass_shrub', R.H, 2),
  fm(124, 'GS4', 'High load humid grass-shrub', 'grass_shrub', R.H, 3),
  // Shrub (SH)
  fm(141, 'SH1', 'Low load dry shrub', 'shrub', R.VL, 3),
  fm(142, 'SH2', 'Moderate load dry shrub', 'shrub', R.L, 4),
  fm(143, 'SH3', 'Moderate load humid shrub', 'shrub', R.L, 4),
  fm(144, 'SH4', 'Low load humid timber-shrub', 'shrub', R.H, 4),
  fm(145, 'SH5', 'High load dry shrub (chaparral)', 'shrub', R.VH, 5),
  fm(146, 'SH6', 'Low load humid shrub', 'shrub', R.H, 4),
  fm(147, 'SH7', 'Very high load dry shrub', 'shrub', R.H, 6),
  fm(148, 'SH8', 'High load humid shrub', 'shrub', R.H, 5),
  fm(149, 'SH9', 'Very high load humid shrub', 'shrub', R.H, 6),
  // Timber-understory (TU)
  fm(161, 'TU1', 'Light load timber-grass-shrub', 'timber_understory', R.L, 5),
  fm(162, 'TU2', 'Moderate load humid timber-shrub', 'timber_understory', R.M, 5),
  fm(163, 'TU3', 'Moderate load timber-grass-shrub', 'timber_understory', R.H, 5),
  fm(164, 'TU4', 'Dwarf conifer with understory', 'timber_understory', R.M, 5),
  fm(165, 'TU5', 'Very high load timber-shrub', 'timber_understory', R.M, 7),
  // Timber litter (TL)
  fm(181, 'TL1', 'Low load compact conifer litter', 'timber_litter', R.VL, 3),
  fm(182, 'TL2', 'Low load broadleaf litter', 'timber_litter', R.VL, 3),
  fm(183, 'TL3', 'Moderate load conifer litter', 'timber_litter', R.VL, 6),
  fm(184, 'TL4', 'Small downed logs', 'timber_litter', R.L, 8),
  fm(185, 'TL5', 'High load conifer litter', 'timber_litter', R.L, 6),
  fm(186, 'TL6', 'Moderate load broadleaf litter', 'timber_litter', R.M, 4),
  fm(187, 'TL7', 'Large downed logs', 'timber_litter', R.L, 12),
  fm(188, 'TL8', 'Long-needle litter', 'timber_litter', R.M, 5),
  fm(189, 'TL9', 'Very high load broadleaf litter', 'timber_litter', R.M, 6),
  // Slash / blowdown (SB)
  fm(201, 'SB1', 'Low load activity fuel', 'slash', R.M, 8),
  fm(202, 'SB2', 'Moderate load activity fuel', 'slash', R.M, 10),
  fm(203, 'SB3', 'High load activity fuel', 'slash', R.H, 12),
  fm(204, 'SB4', 'High load blowdown', 'slash', R.VH, 14),
];

/** Name → FBFM40 code, for tests and the synthetic provider. */
export const FBFM: Record<string, number> = Object.fromEntries(
  FUEL_MODELS.map((m) => [m.key, m.code]),
);

/** O(1) hot-path lookups indexed by FBFM40 code (0–255). */
export const FUEL_BY_CODE: readonly (FuelModel | undefined)[] = (() => {
  const arr = new Array<FuelModel | undefined>(256);
  for (const m of FUEL_MODELS) arr[m.code] = m;
  return arr;
})();
export const FUEL_BURNABLE: Uint8Array = (() => {
  const arr = new Uint8Array(256);
  for (const m of FUEL_MODELS) arr[m.code] = m.burnable ? 1 : 0;
  return arr;
})();
export const FUEL_RESIDENCE_MIN: Float32Array = (() => {
  const arr = new Float32Array(256);
  for (const m of FUEL_MODELS) arr[m.code] = m.residenceMin;
  return arr;
})();

/** Display metadata per fuel group (overlay tint + legend). */
export const FUEL_GROUPS: Record<FuelGroup, { label: string; color: [number, number, number]; overlayAlpha: number }> = {
  grass: { label: 'Grass', color: [179, 162, 74], overlayAlpha: 84 },
  grass_shrub: { label: 'Grass-shrub', color: [154, 154, 76], overlayAlpha: 84 },
  shrub: { label: 'Shrub', color: [125, 143, 74], overlayAlpha: 84 },
  timber_understory: { label: 'Timber understory', color: [92, 122, 68], overlayAlpha: 84 },
  timber_litter: { label: 'Timber litter', color: [79, 112, 66], overlayAlpha: 84 },
  slash: { label: 'Slash / blowdown', color: [138, 107, 61], overlayAlpha: 84 },
  water: { label: 'Water', color: [28, 77, 94], overlayAlpha: 165 },
  developed: { label: 'Developed', color: [90, 95, 102], overlayAlpha: 120 },
  barren: { label: 'Barren', color: [110, 103, 93], overlayAlpha: 120 },
  agriculture: { label: 'Agriculture', color: [160, 140, 82], overlayAlpha: 100 },
  snow: { label: 'Snow / ice', color: [200, 210, 218], overlayAlpha: 120 },
};

/**
 * Atmospheric values at one time and place. Wind direction follows the
 * meteorological convention used by Open-Meteo and the WindDial.
 */
export interface EnvironmentState {
  /** Wind speed at 10 m above ground, converted to midflame speed by fuel bed. */
  windSpeedMps: number;
  /** Direction the wind blows FROM, degrees clockwise from north. */
  windFromDeg: number;
  relHumidityPct: number;
  airTempC: number;
}

/**
 * The engine's only atmospheric input. Implementations resolve any
 * time-dependent coarse data once per tick, then copy samples into a caller
 * owned object so the burning-cell hot path does not allocate.
 */
export interface EnvironmentField {
  readonly mode: 'manual' | 'live';
  resolveTick(simMinutes: number): void;
  sampleInto(lat: number, lng: number, out: EnvironmentState): void;
}

/** Constant MANUAL field; all coordinates and ticks return the same values. */
export class ConstantEnvironmentField implements EnvironmentField {
  readonly mode = 'manual' as const;
  readonly value: EnvironmentState;

  constructor(value: EnvironmentState) {
    this.value = { ...value };
  }

  resolveTick(_simMinutes: number): void {}

  sampleInto(_lat: number, _lng: number, out: EnvironmentState): void {
    out.windSpeedMps = this.value.windSpeedMps;
    out.windFromDeg = this.value.windFromDeg;
    out.relHumidityPct = this.value.relHumidityPct;
    out.airTempC = this.value.airTempC;
  }
}

/**
 * Calibration reference: at 62.5 m cells one tick represents one simulated
 * minute. Tick duration scales with cell size (minutesPerTick =
 * cellSizeM / REFERENCE_CELL_M) so the physical rate of spread (m/min) is
 * invariant under grid resolution — halving the cell size doubles the tick
 * rate instead of silently halving fire speed.
 */
export const REFERENCE_CELL_M = 62.5;

export interface SimTuning {
  /**
   * Dimensionless multiplier on every effective rate of spread. The engine's
   * per-pair ignition probability is
   *   p = min(spreadScale · minutesPerTick · ROS_eff / distM, maxSpreadProb)
   * so expected crossing time equals dist / ROS_eff — the CA front advances
   * at the physical ROS.
   */
  spreadScale: number;
  /**
   * Upper probability clamp. Also the CFL-style speed ceiling: the fastest
   * representable front is maxSpreadProb · cellSize / minutesPerTick
   * (≈ 56 m/min at the defaults) — extreme grass models saturate slightly.
   */
  maxSpreadProb: number;
  /**
   * Simulated minutes represented by one tick. Derived from cell size by the
   * engine (cellSizeM / REFERENCE_CELL_M) unless explicitly overridden.
   */
  minutesPerTick: number;
}

/** Precomputed geometry for one of the 8 neighbor directions. */
export interface DirEntry {
  dr: number;
  dc: number;
  /** Center-to-center distance in meters (√2 · cellSize on diagonals). */
  distM: number;
  /** Unit vector of the spread direction: east and north components. */
  ue: number;
  un: number;
}

export interface TickStats {
  tick: number;
  simMinutes: number;
  burningCount: number;
  burnedCount: number;
  ignitedThisTick: number;
  /** Total fire footprint (burning + burned) in hectares. */
  footprintHa: number;
}

export const DEFAULT_TUNING: Omit<SimTuning, 'minutesPerTick'> = {
  spreadScale: 1,
  maxSpreadProb: 0.9,
};

export const DEFAULT_ENV: EnvironmentState = {
  windSpeedMps: 6,
  windFromDeg: 240,
  relHumidityPct: 28,
  airTempC: 31,
};
