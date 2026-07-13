import { FactorRegistry, type InfluenceContext, type SpreadFactor } from './factors';
import { SimGrid } from './grid';
import { mulberry32, deriveSeed, type Rng } from './rng';
import type { ProviderSet } from './data/providers';
import { computeRiskScore } from './risk';
import {
  CellState,
  DEFAULT_ENV,
  DEFAULT_TUNING,
  FUEL_BURNABLE,
  FUEL_RESIDENCE_MIN,
  REFERENCE_CELL_M,
  type EnvironmentField,
  type EnvironmentState,
  type GridConfig,
  type SimTuning,
  type TickStats,
} from './types';
import { hasRothermelFuelModel, midflameWindSpeedMps, rothermelSpreadRateMPerMin, type DeadFuelMoisturePct } from './rothermel';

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
  /** Terrain gradient prepared once after elevation loads; indexed per source cell. */
  private readonly slopeGrade: Float32Array;
  private readonly slopeTowardE: Float32Array;
  private readonly slopeTowardN: Float32Array;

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

    // Attack window per fuel: traversal at the documented 6/7/8% benchmark
    // no-wind/no-slope Rothermel ROS, plus the catalog flaming residence.
    // This is duration calibration only; every spread attempt uses its actual
    // cell moisture, wind, and slope through the same Rothermel path below.
    this.burnTicksByCode = new Uint16Array(256);
    for (let code = 0; code < 256; code++) {
      const res = FUEL_RESIDENCE_MIN[code];
      const ros = rothermelSpreadRateMPerMin(code, 6, 7, 8, 0, 0, 1, 0, 0, 1, 0, 1);
      if (res > 0 && ros > 0) {
        const attackMin = this.grid.cellSizeM / ros + res;
        this.burnTicksByCode[code] = Math.max(1, Math.round(attackMin / this.tuning.minutesPerTick));
      }
    }
    this.slopeGrade = new Float32Array(this.grid.size);
    this.slopeTowardE = new Float32Array(this.grid.size);
    this.slopeTowardN = new Float32Array(this.grid.size);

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
    // Moisture coverage depends on the installed LANDFIRE burnability mask.
    // Preserve synchronous fixture preparation while sequencing live moisture after fuel.
    const rasterPrerequisites: Promise<void>[] = [];
    for (const provider of [opts.providers.elevation, opts.providers.fuel]) {
      try {
        const work = provider.fill(this.grid);
        if (work && typeof work.then === 'function') rasterPrerequisites.push(work);
      } catch (error) {
        rasterPrerequisites.push(Promise.reject(error));
      }
    }
    if (rasterPrerequisites.length === 0) enqueue(() => opts.providers.deadFuelMoisture.fill(this.grid));
    else pending.push(Promise.all(rasterPrerequisites).then(() => opts.providers.deadFuelMoisture.fill(this.grid)));
    for (const slot of this.registry.list()) enqueue(() => slot.factor.prepare?.({ grid: this.grid, env: this.env }));
    if (pending.length === 0) {
      try {
        this.finishPreparation();
        this.readiness = 'ready';
        this.ready = Promise.resolve();
      } catch (error) {
        this.readiness = 'error';
        this.readinessError = error instanceof Error ? error : new Error(String(error));
        this.ready = Promise.reject(this.readinessError);
      }
    } else {
      this.ready = Promise.allSettled(pending).then((results) => {
        const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failed) throw failed.reason;
        this.finishPreparation();
        this.readiness = 'ready';
      }).catch((error: unknown) => {
        this.readiness = 'error';
        this.readinessError = error instanceof Error ? error : new Error(String(error));
        throw this.readinessError;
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

        // Rothermel ROS is evaluated exactly once for this receiving fuel bed.
        // Custom extension factors may still gate probability (for example a
        // road firebreak), but fuel, moisture, wind, and slope have one path.
        const rosEff = rothermelSpreadRateMPerMin(
          fuel[to],
          grid.deadFuelMoisture1hPct[to] as DeadFuelMoisturePct,
          grid.deadFuelMoisture10hPct[to] as DeadFuelMoisturePct,
          grid.deadFuelMoisture100hPct[to] as DeadFuelMoisturePct,
          midflameWindSpeedMps(fuel[to], this.localEnv.windSpeedMps),
          ctx.windTowardE,
          ctx.windTowardN,
          this.slopeGrade[from],
          this.slopeTowardE[from],
          this.slopeTowardN[from],
          dir.ue,
          dir.un,
        );
        if (rosEff <= 0) continue;
        let p =
          (tuning.spreadScale * tuning.minutesPerTick * rosEff * this.registry.combined(ctx, from, to, dir)) /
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

  private finishPreparation(): void {
    const { grid } = this;
    for (let i = 0; i < grid.size; i++) {
      const fuelCode = grid.fuel[i];
      if (!hasRothermelFuelModel(fuelCode)) {
        throw new Error(`Unsupported FBFM40 fuel code ${fuelCode} at cell ${i}`);
      }
      if (FUEL_BURNABLE[fuelCode]) {
        this.validateMoisture('1-hour', grid.deadFuelMoisture1hPct[i], i);
        this.validateMoisture('10-hour', grid.deadFuelMoisture10hPct[i], i);
        this.validateMoisture('100-hour', grid.deadFuelMoisture100hPct[i], i);
      }
    }
    for (let row = 0; row < grid.rows; row++) {
      const northRow = Math.max(0, row - 1);
      const southRow = Math.min(grid.rows - 1, row + 1);
      for (let col = 0; col < grid.cols; col++) {
        const westCol = Math.max(0, col - 1);
        const eastCol = Math.min(grid.cols - 1, col + 1);
        const i = row * grid.cols + col;
        const eastRise = grid.elevation[row * grid.cols + eastCol] - grid.elevation[row * grid.cols + westCol];
        const northRise = grid.elevation[northRow * grid.cols + col] - grid.elevation[southRow * grid.cols + col];
        const eastRun = Math.max(1, eastCol - westCol) * grid.cellSizeM;
        const northRun = Math.max(1, southRow - northRow) * grid.cellSizeM;
        const eastGrade = eastRise / eastRun;
        const northGrade = northRise / northRun;
        const grade = Math.hypot(eastGrade, northGrade);
        this.slopeGrade[i] = grade;
        if (grade > 0) {
          this.slopeTowardE[i] = eastGrade / grade;
          this.slopeTowardN[i] = northGrade / grade;
        }
      }
    }
  }
  private validateMoisture(timeLag: string, value: number, cell: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 300) {
      throw new Error(`${timeLag} dead-fuel moisture at cell ${cell} must be finite and within 0–300% dry mass; received ${value}`);
    }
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
