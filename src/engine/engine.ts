import { FactorRegistry, type InfluenceContext, type SpreadFactor } from './factors';
import { SimGrid } from './grid';
import { mulberry32, deriveSeed, type Rng } from './rng';
import type { ProviderSet } from './data/providers';
import { computeRiskScore } from './risk';
import {
  BASE_ROS_M_PER_MIN,
  CellState,
  DEFAULT_ENV,
  DEFAULT_TUNING,
  FUEL_BURNABLE,
  FUEL_RESIDENCE_MIN,
  FUEL_ROS,
  REFERENCE_CELL_M,
  type EnvironmentField,
  type EnvironmentState,
  type GridConfig,
  type SimTuning,
  type TickStats,
} from './types';

export interface EngineOptions {
  grid: GridConfig;
  tuning?: Partial<SimTuning>;
  environmentField: EnvironmentField;
  /** Complete provider set. Production elevation is mandatory and fail-closed. */
  providers: ProviderSet;
  /** Spread factors; defaults come from factors/index.ts at the call site. */
  factors: SpreadFactor[];
  factorOverrides?: Record<string, { enabled?: boolean; weight?: number }>;
}

/**
 * 8-neighborhood union correction: forward cardinal + two forward diagonals
 * (each 1/√2 the per-meter hazard) jointly attack a frontier cell, so raw
 * pair probabilities would advance the front (1 + 2/√2) = (1 + √2)× faster
 * than the calibrated pair rate for small p.
 */
const CA_GEOMETRY_FACTOR = 1 + Math.SQRT2;

/**
 * Probabilistic cellular-automaton wildfire engine.
 *
 * Pure TypeScript, no DOM dependencies — runs identically in the browser,
 * in a worker, or under vitest. Deterministic for a given (seed, area,
 * inputs, action sequence).
 */
export class SimulationEngine {
  readonly grid: SimGrid;
  readonly registry = new FactorRegistry();
  readonly tuning: SimTuning;
  /** Settles only after every provider/factor prepare for this engine settles. */
  readonly ready: Promise<void>;
  readiness: 'loading' | 'ready' | 'error' = 'loading';
  readinessError: Error | null = null;

  /** Reusable representative sample exposed to UI/store consumers. */
  readonly env: EnvironmentState = { ...DEFAULT_ENV };
  environmentField: EnvironmentField;
  /** Provenance of the values currently stored in `env`. */
  representativeSample: 'active-front' | 'grid-center' = 'grid-center';
  tick = 0;

  private rng: Rng;
  private burning: number[] = [];
  private burnedCount = 0;
  private lastIgnited = 0;
  private listeners = new Set<(stats: TickStats) => void>();
  /** Residence minutes → ticks, precomputed per FBFM40 code for this grid's tick duration. */
  private readonly burnTicksByCode: Uint16Array;
  /** One caller-owned source-local sample, reused for every burning cell. */
  private readonly localEnv: EnvironmentState = { ...DEFAULT_ENV };

  constructor(opts: EngineOptions) {
    this.grid = new SimGrid(opts.grid);
    this.tuning = {
      ...DEFAULT_TUNING,
      // Resolution invariance: tick duration scales with cell size so the
      // physical rate of spread does not depend on grid resolution.
      minutesPerTick: this.grid.cellSizeM / REFERENCE_CELL_M,
      ...opts.tuning,
    };
    this.environmentField = opts.environmentField;
    this.environmentField.resolveTick(0);
    this.sampleGridCenter(this.env);
    this.rng = mulberry32(deriveSeed(opts.grid.seed, 0));

    // Attack window per fuel: a cell keeps igniting neighbors while the front
    // physically occupies it. Occupation = traversal time (cellSize / ROS_ref)
    // + flaming residence. The traversal term keeps the front self-sustaining
    // at every resolution (branching ≈ 1 + residence·ROS/cellSize ≥ 1); the
    // residence term is the physical flaming duration on top.
    this.burnTicksByCode = new Uint16Array(256);
    for (let code = 0; code < 256; code++) {
      const res = FUEL_RESIDENCE_MIN[code];
      const ros = FUEL_ROS[code];
      if (res > 0 && ros > 0) {
        const attackMin = this.grid.cellSizeM / ros + res;
        this.burnTicksByCode[code] = Math.max(1, Math.round(attackMin / this.tuning.minutesPerTick));
      }
    }

    for (const f of opts.factors) {
      this.registry.register(f, opts.factorOverrides?.[f.id]);
    }

    const pending: Promise<void>[] = [];
    const enqueue = (start: () => void | Promise<void>) => {
      try {
        const work = start();
        if (work && typeof work.then === 'function') pending.push(work);
      } catch (error) {
        pending.push(Promise.reject(error));
      }
    };
    for (const provider of [opts.providers.elevation, opts.providers.fuel, opts.providers.moisture]) {
      enqueue(() => provider.fill(this.grid));
    }
    for (const slot of this.registry.list()) {
      enqueue(() => slot.factor.prepare?.({ grid: this.grid, env: this.env }));
    }
    if (pending.length === 0) {
      this.readiness = 'ready';
      this.ready = Promise.resolve();
    } else {
      this.ready = Promise.allSettled(pending).then((results) => {
        const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failed) {
          this.readiness = 'error';
          this.readinessError = failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason));
          throw this.readinessError;
        }
        this.readiness = 'ready';
      });
    }
  }


  /** Atomically activate a field and refresh its grid-center display sample. */
  setEnvironmentField(field: EnvironmentField): void {
    this.environmentField = field;
    field.resolveTick(this.tick * this.tuning.minutesPerTick);
    this.sampleGridCenter(this.env);
  }

  /** Ticks a cell of this fuel code sustains combustion on this grid (residence ÷ tick duration). */
  burnTicksFor(code: number): number {
    return this.burnTicksByCode[code];
  }

  /** Currently burning cell indices (renderer diffing). Valid until the next step. */
  get burningCells(): readonly number[] {
    return this.burning;
  }

  /** Ignite a cell. Returns false when out of bounds, unburnable, or already hit. */
  ignite(row: number, col: number): boolean {
    if (this.readiness !== 'ready') return false;
    if (!this.grid.inBounds(row, col)) return false;
    const i = this.grid.idx(row, col);
    const { state, fuel, burnTimer, ignitionTick } = this.grid;
    if (state[i] !== CellState.Fuel || FUEL_BURNABLE[fuel[i]] === 0) return false;
    state[i] = CellState.Burning;
    burnTimer[i] = this.burnTicksByCode[fuel[i]];
    ignitionTick[i] = this.tick;
    this.burning.push(i);
    this.emit();
    return true;
  }

  /**
   * Advance one tick: every burning cell attempts to ignite its 8 neighbors,
   * then burns down by one. Newly ignited cells start spreading next tick.
   */
  step(): TickStats {
    if (this.readiness !== 'ready') return this.stats();
    const { grid, tuning } = this;
    const { state, fuel, burnTimer, ignitionTick } = grid;
    const dirs = grid.dirs;
    const field = this.environmentField;
    field.resolveTick(this.tick * tuning.minutesPerTick);
    const ctx: InfluenceContext = {
      grid,
      env: this.localEnv,
      tick: this.tick,
      windTowardE: 0,
      windTowardN: 1,
    };

    if (this.burning.length === 0) {
      this.sampleGridCenter(this.env);
      this.lastIgnited = 0;
      return this.stats();
    }

    let representativeRisk = -1;
    const ignited: number[] = [];
    for (const from of this.burning) {
      const row = grid.rowOf(from);
      const col = grid.colOf(from);
      const lat = grid.bbox.north - ((row + 0.5) / grid.rows) * (grid.bbox.north - grid.bbox.south);
      const lng = grid.bbox.west + ((col + 0.5) / grid.cols) * (grid.bbox.east - grid.bbox.west);
      field.sampleInto(lat, lng, this.localEnv);
      this.prepareSourceWind(ctx);
      const sourceRisk = computeRiskScore(this.localEnv);
      if (sourceRisk > representativeRisk) {
        representativeRisk = sourceRisk;
        this.copyEnvironment(this.localEnv, this.env);
        this.representativeSample = 'active-front';
      }
      for (let d = 0; d < 8; d++) {
        const dir = dirs[d];
        const nr = row + dir.dr;
        const nc = col + dir.dc;
        if (!grid.inBounds(nr, nc)) continue;
        const to = nr * grid.cols + nc;
        if (state[to] !== CellState.Fuel) continue;
        if (FUEL_BURNABLE[fuel[to]] === 0) continue;

        // ROS-calibrated ignition probability. A frontier cell is attacked
        // along its cardinal axis AND both forward diagonals (each 1/√2 as
        // likely per meter), so the union of independent per-pair rolls would
        // advance the front (1 + √2)× faster than the pair rate — the
        // CA_GEOMETRY_FACTOR normalizes that out. After normalization the
        // realized front speed matches ROS_eff (verified in the calibration
        // tests). Distance sits in the denominator: diagonals are √2 slower.
        const rosEff = BASE_ROS_M_PER_MIN * this.registry.combined(ctx, from, to, dir);
        if (rosEff <= 0) continue;
        let p =
          (tuning.spreadScale * tuning.minutesPerTick * rosEff) /
          (dir.distM * CA_GEOMETRY_FACTOR);
        if (p > tuning.maxSpreadProb) p = tuning.maxSpreadProb;

        if (this.rng() < p) {
          state[to] = CellState.Burning;
          burnTimer[to] = this.burnTicksByCode[fuel[to]];
          ignitionTick[to] = this.tick;
          ignited.push(to);
        }
      }
    }

    // Burn down; retire exhausted cells.
    const survivors: number[] = [];
    for (const i of this.burning) {
      if (--burnTimer[i] <= 0) {
        state[i] = CellState.Burned;
        this.burnedCount++;
      } else {
        survivors.push(i);
      }
    }
    for (const i of ignited) survivors.push(i);
    this.burning = survivors;
    this.lastIgnited = ignited.length;
    this.tick++;
    if (this.burning.length === 0) this.sampleGridCenter(this.env);

    const stats = this.stats();
    this.emit(stats);
    return stats;
  }

  /** Extinguish all fire and reset the clock; terrain layers are kept. */
  resetFires(): void {
    const { state, burnTimer, ignitionTick } = this.grid;
    state.fill(CellState.Fuel);
    burnTimer.fill(0);
    ignitionTick.fill(-1);
    this.burning = [];
    this.burnedCount = 0;
    this.lastIgnited = 0;
    this.tick = 0;
    this.rng = mulberry32(deriveSeed(this.grid.seed, 0));
    this.environmentField.resolveTick(0);
    this.sampleGridCenter(this.env);
    this.emit();
  }

  stats(): TickStats {
    const footprint = this.burning.length + this.burnedCount;
    return {
      tick: this.tick,
      simMinutes: this.tick * this.tuning.minutesPerTick,
      burningCount: this.burning.length,
      burnedCount: this.burnedCount,
      ignitedThisTick: this.lastIgnited,
      footprintHa: (footprint * this.grid.cellSizeM * this.grid.cellSizeM) / 10_000,
    };
  }

  onTick(cb: (stats: TickStats) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private sampleGridCenter(out: EnvironmentState): void {
    const { bbox } = this.grid;
    this.environmentField.sampleInto(
      (bbox.north + bbox.south) / 2,
      (bbox.east + bbox.west) / 2,
      out,
    );
    this.representativeSample = 'grid-center';
  }

  private prepareSourceWind(ctx: InfluenceContext): void {
    if (ctx.env.windSpeedMps <= 0.01) {
      ctx.windTowardE = 0;
      ctx.windTowardN = 1;
      return;
    }
    // Convert meteorological "blowing FROM" to a "blowing TOWARD" unit vector.
    const towardRad = (((ctx.env.windFromDeg + 180) % 360) * Math.PI) / 180;
    ctx.windTowardE = Math.sin(towardRad);
    ctx.windTowardN = Math.cos(towardRad);
  }

  private copyEnvironment(from: EnvironmentState, to: EnvironmentState): void {
    to.windSpeedMps = from.windSpeedMps;
    to.windFromDeg = from.windFromDeg;
    to.relHumidityPct = from.relHumidityPct;
    to.airTempC = from.airTempC;
  }

  private emit(stats: TickStats = this.stats()): void {
    for (const cb of this.listeners) cb(stats);
  }
}
