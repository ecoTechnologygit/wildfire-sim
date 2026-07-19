import { FactorRegistry, type InfluenceContext, type SpreadFactor } from './factors';
import { SimGrid } from './grid';
import { mulberry32, mulberry32At, deriveSeed, MulberrySequence, type Rng } from './rng';
import {
  EmberCalibrationProvenanceCode,
  EmberDiagnosticReasonCode,
  EmberEventOutcome,
  EmberEventRing,
  expectedEmberCandidates,
  isDouglasFirEligibleEvt,
  randomFrontParameters,
  sampleConditionalRandomFrontDistanceM,
  samplePoisson,
  albiniMaximumDistanceM,
  approximateAlbiniSurfaceFuelModelForFbfm40,
  FBFM40_ALBINI_APPROXIMATION_DISCLOSURE,
  SPHERICAL_PROXY_DISCLOSURE,
} from './spotting';
import {
  CROWN_INITIATION_DISCLOSURE,
  CROWN_MIXED_VINTAGE_PROVENANCE,
  CrownEventRing,
  classifyCrownInitiationInto,
  type CrownThresholdResult,
} from './crown';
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
import { byramFirelineIntensityMWPerM, hasRothermelFuelModel, midflameWindSpeedMps, rothermelSpreadRateMPerMin, type DeadFuelMoisturePct } from './rothermel';

export type EnginePublicationStatus = 'private' | 'published' | 'superseded' | 'disposed';

/** Store-owned lifecycle state observed by the engine but not exposed for mutation. */
export interface EnginePublicationLifecycle {
  readonly state: Exclude<EnginePublicationStatus, 'disposed'>;
}

export interface EngineOptions {
  grid: GridConfig;
  tuning?: Partial<SimTuning>;
  environmentField: EnvironmentField;
  /** Complete provider set. Production elevation is mandatory and fail-closed. */
  providers: ProviderSet;
  /** Spread factors; defaults come from factors/index.ts at the call site. */
  /** Independently controlled research-only nonlocal proposal mechanism. */
  spottingEnabled?: boolean;
  factors: SpreadFactor[];
  factorOverrides?: Record<string, { enabled?: boolean; weight?: number }>;
  /** Omit for standalone engines; stores pass a private lifecycle controller. */
  publicationLifecycle?: EnginePublicationLifecycle;
}

/**
 * 8-neighborhood union correction: forward cardinal + two forward diagonals
 * (each 1/√2 the per-meter hazard) jointly attack a frontier cell, so raw
 * pair probabilities would advance the front (1 + 2/√2) = (1 + √2)× faster
 * than the calibrated pair rate for small p.
 */
const CA_GEOMETRY_FACTOR = 1 + Math.SQRT2;
const NUMERIC_ASCENDING = (a: number, b: number): number => a - b;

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
  /** Settles after required local-spread providers/factors prepare; EVT remains fail-closed for spotting only. */
  readonly ready: Promise<void>;
  /** EVT remains background for local engine consumers; manifest owners may await it explicitly. */
  readonly spottingReady: Promise<void>;
  /** CBH remains background for surface-only consumers; manifest owners require it explicitly. */
  readonly crownReady: Promise<void>;
  readiness: 'loading' | 'ready' | 'error' = 'loading';
  readinessError: Error | null = null;

  /** Reusable representative sample exposed to UI/store consumers. */
  readonly env: EnvironmentState = { ...DEFAULT_ENV };
  environmentField: EnvironmentField;
  /** Provenance of the values currently stored in `env`. */
  representativeSample: 'active-front' | 'grid-center' = 'grid-center';
  tick = 0;
  /** Independent toggle; it is inert until the mandatory EVT coverage is ready. */
  spottingEnabled: boolean;
  spottingStatus: 'unavailable' | 'loading' | 'ready' = 'unavailable';
  spottingError: string | null = null;
  readonly emberEvents = new EmberEventRing();
  readonly spottingDisclosure = SPHERICAL_PROXY_DISCLOSURE;
  /** Policy disclosure retained with UI and every inspected ember event. */
  readonly spottingAlbiniApproximationDisclosure = FBFM40_ALBINI_APPROXIMATION_DISCLOSURE;
  crownStatus: 'unavailable' | 'loading' | 'ready' = 'unavailable';
  crownError: string | null = null;
  readonly crownEvents = new CrownEventRing();
  readonly crownDisclosure = CROWN_INITIATION_DISCLOSURE;
  readonly crownMixedVintageProvenance = CROWN_MIXED_VINTAGE_PROVENANCE;
  /** Provider ownership is generation-scoped; dispose aborts replaced async work. */
  private readonly providers: ProviderSet;
  private readonly publicationLifecycle: EnginePublicationLifecycle;
  private disposed = false;

  private burning: number[] = [];
  private burnedCount = 0;
  private lastIgnited = 0;
  private listeners = new Set<(stats: TickStats) => void>();
  /** Residence minutes → ticks, precomputed per FBFM40 code for this grid's tick duration. */
  private readonly burnTicksByCode: Uint16Array;
  /** One caller-owned source-local sample, reused for every burning cell. */
  private readonly localEnv: EnvironmentState = { ...DEFAULT_ENV };
  /** Exact per-source samples bridge ordered local proposals to sorted ember proposals without re-sampling. */
  private readonly sourceWindSpeed: Float64Array;
  private readonly sourceWindFrom: Float64Array;
  private readonly sourceHumidity: Float64Array;
  private readonly sourceAirTemp: Float64Array;
  private readonly sourceWindTowardE: Float64Array;
  private readonly sourceWindTowardN: Float64Array;
  /** Once-per-source Byram result, reused by crown and ember diagnostics. */
  private readonly sourceByramIntensityMWPerM: Float64Array;
  private readonly crownThresholdResult: CrownThresholdResult = {
    classification: 0,
    reason: 0,
    intensityKWPerM: Number.NaN,
    criticalIntensityKWPerM: Number.NaN,
  };
  /** Terrain gradient prepared once after elevation loads; indexed per source cell. */
  private readonly slopeGrade: Float32Array;
  private readonly slopeTowardE: Float32Array;
  private readonly slopeTowardN: Float32Array;
  /** Reused frozen-frontier and proposal storage: no proposal-time allocations. */
  private readonly frontier: number[] = [];
  private readonly emberFrontier: number[] = [];
  private readonly localProposal: Uint8Array;
  private readonly emberProposal: Uint8Array;
  private readonly emberSourceProposal: Int32Array;
  private readonly proposalTargets: number[] = [];
  private readonly nextBurning: number[] = [];
  /** Cells that burned out (Burning → Burned) this tick, in commit order. Valid until the next step. */
  private readonly retiredCellsBuf: number[] = [];
  /** Currently-burning cells whose crownClassification was RE-evaluated to a
   *  DIFFERENT value this tick (Phase 2 re-evaluates every frontier cell
   *  every tick, but the classification itself only rarely flips) — lets
   *  the renderer keep 'base'-mode uploads O(changes) instead of O(frontier)
   *  without missing a crown-marker color update on an otherwise-unchanged
   *  burning cell. Valid until the next step, same contract as ignitedCells/
   *  retiredCells. */
  private readonly crownChangedBuf: number[] = [];
  /** Pre-T6 sequential local stream, preserved whenever spotting is inert. */
  private rng: Rng;
  /** Reusable per-source ember draw stream: `reseed` per source, zero closure allocation. */
  private readonly emberRng = new MulberrySequence();
  /** Successful local source retained independently from ember evidence for `both`. */
  private readonly localSourceProposal: Int32Array;
  /**
   * Instance-held influence context, reused across every step(); every
   * mutable field is fully overwritten each phase before use (see step()).
   * `grid` is defined as a getter (not a stored data property) deliberately:
   * a persistent second own-property reference to the grid's typed arrays
   * measurably regresses this codebase's test tooling (traced to well over
   * 1000x on affected specs) even though the object itself never changes
   * identity — the getter keeps `ctx.grid` byte-identical to `this.grid`
   * without adding that second retained reference.
   */
  private readonly ctx: InfluenceContext;

  constructor(opts: EngineOptions) {
    this.grid = new SimGrid(opts.grid);
    this.ctx = { env: this.localEnv, tick: 0, windTowardE: 0, windTowardN: 1 } as InfluenceContext;
    Object.defineProperty(this.ctx, 'grid', { get: () => this.grid });
    this.tuning = {
      ...DEFAULT_TUNING,
      // Resolution invariance: tick duration scales with cell size so the
      // physical rate of spread does not depend on grid resolution.
      minutesPerTick: this.grid.cellSizeM / REFERENCE_CELL_M,
      ...opts.tuning,
    };
    this.publicationLifecycle = opts.publicationLifecycle ?? { state: 'published' };
    this.environmentField = opts.environmentField;
    this.providers = opts.providers;
    this.environmentField.resolveTick(0);
    this.sampleGridCenter(this.env);
    this.spottingEnabled = opts.spottingEnabled ?? false;
    this.rng = mulberry32(deriveSeed(this.grid.simSeed, 0));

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
    this.sourceWindSpeed = new Float64Array(this.grid.size);
    this.sourceWindFrom = new Float64Array(this.grid.size);
    this.sourceHumidity = new Float64Array(this.grid.size);
    this.sourceAirTemp = new Float64Array(this.grid.size);
    this.sourceWindTowardE = new Float64Array(this.grid.size);
    this.sourceWindTowardN = new Float64Array(this.grid.size);
    this.sourceByramIntensityMWPerM = new Float64Array(this.grid.size);
    this.slopeTowardE = new Float32Array(this.grid.size);
    this.slopeTowardN = new Float32Array(this.grid.size);
    this.localProposal = new Uint8Array(this.grid.size);
    this.emberProposal = new Uint8Array(this.grid.size);
    this.emberSourceProposal = new Int32Array(this.grid.size).fill(-1);
    this.localSourceProposal = new Int32Array(this.grid.size).fill(-1);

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
    if (opts.providers.windField) enqueue(() => opts.providers.windField!.fill(this.grid));
    for (const slot of this.registry.list()) enqueue(() => slot.factor.prepare?.({ grid: this.grid, env: this.env }));
    if (opts.providers.spottingEligibility) {
      this.spottingStatus = 'loading';
      const complete = () => { this.spottingStatus = 'ready'; };
      const fail = (error: unknown) => {
        this.spottingStatus = 'unavailable';
        this.spottingError = error instanceof Error ? error.message : String(error);
        throw error;
      };
      if (rasterPrerequisites.length === 0) {
        try {
          const work = opts.providers.spottingEligibility.fill(this.grid);
          this.spottingReady = work && typeof work.then === 'function'
            ? work.then(complete, fail)
            : (complete(), Promise.resolve());
        } catch (error) {
          this.spottingReady = Promise.reject(error).then(complete, fail);
        }
      } else {
        this.spottingReady = Promise.all(rasterPrerequisites)
          .then(() => opts.providers.spottingEligibility!.fill(this.grid))
          .then(complete, fail);
      }
    } else {
      this.spottingReady = Promise.resolve();
    }
    // Keep background/provider disposal rejections observed for local-engine
    // consumers; manifest owners still await `spottingReady` fail-closed.
    void this.spottingReady.catch(() => undefined);
    if (opts.providers.crown) {
      this.crownStatus = 'loading';
      const complete = () => { this.crownStatus = 'ready'; };
      const fail = (error: unknown) => {
        this.crownStatus = 'unavailable';
        this.crownError = error instanceof Error ? error.message : String(error);
        throw error;
      };
      if (rasterPrerequisites.length === 0) {
        try {
          const work = opts.providers.crown.fill(this.grid);
          this.crownReady = work && typeof work.then === 'function'
            ? work.then(complete, fail)
            : (complete(), Promise.resolve());
        } catch (error) {
          this.crownReady = Promise.reject(error).then(complete, fail);
        }
      } else {
        this.crownReady = Promise.all(rasterPrerequisites)
          .then(() => opts.providers.crown!.fill(this.grid))
          .then(complete, fail);
      }
    } else {
      this.crownReady = Promise.resolve();
    }
    // Crown-provider failure is fail-closed for classification, not surface simulation.
    void this.crownReady.catch(() => undefined);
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

  /** Publication state is engine-visible even when a store retains a direct reference. */
  get publicationStatus(): EnginePublicationStatus {
    return this.disposed ? 'disposed' : this.publicationLifecycle.state;
  }

  /** Only a prepared, currently published, intact generation may mutate simulation state. */
  get runnable(): boolean {
    return this.readiness === 'ready' && this.publicationStatus === 'published';
  }

  /**
   * Ends provider-owned work for a replaced engine generation. Readiness may
   * still settle afterward, but stale callbacks cannot retain external work.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.providers.elevation.dispose?.();
    this.providers.fuel.dispose?.();
    this.providers.deadFuelMoisture.dispose?.();
    this.providers.spottingEligibility?.dispose?.();
    this.providers.crown?.dispose?.();
  }


  /** Atomically activate a field and refresh its grid-center display sample. */
  setEnvironmentField(field: EnvironmentField): void {
    if (!this.runnable) return;
    this.environmentField = field;
    field.resolveTick(this.tick * this.tuning.minutesPerTick);
    this.sampleGridCenter(this.env);
  }
  /** Enable/disable nonlocal proposals without changing local spread readiness. */
  setSpottingEnabled(enabled: boolean): void {
    if (!this.runnable) return;
    this.spottingEnabled = enabled;
    this.emit();
  }

  /** Ticks a cell of this fuel code sustains combustion on this grid (residence ÷ tick duration). */
  burnTicksFor(code: number): number {
    return this.burnTicksByCode[code];
  }

  /** Currently burning cell indices (renderer diffing). Valid until the next step. */
  get burningCells(): readonly number[] {
    return this.burning;
  }

  /** Cells committed as new ignitions this tick (local, ember, or both). Valid until the next step. */
  get ignitedCells(): readonly number[] {
    return this.proposalTargets;
  }

  /** Cells that burned out (Burning → Burned) this tick. Valid until the next step. */
  get retiredCells(): readonly number[] {
    return this.retiredCellsBuf;
  }

  /** Currently-burning cells whose crownClassification changed value this tick. Valid until the next step. */
  get crownChangedCells(): readonly number[] {
    return this.crownChangedBuf;
  }

  /**
   * Ignite a cell. Returns false when out of bounds, unburnable, or already hit.
   * Also pushed onto `proposalTargets` (the `ignitedCells` view) even though this
   * bypasses the commit loop: the renderer's `tickUpdate` relies on `ignitedCells`
   * to know which cells need a fresh paint/upload, and a manual ignition (the UI's
   * click-to-ignite path) is exactly such a change. `proposalTargets` is cleared at
   * the top of every `step()`, so this cannot leak into or corrupt a real commit.
   */
  ignite(row: number, col: number): boolean {
    if (!this.runnable) return false;
    if (!this.grid.inBounds(row, col)) return false;
    const i = this.grid.idx(row, col);
    const { state, fuel, burnTimer, ignitionTick } = this.grid;
    if (state[i] !== CellState.Fuel || FUEL_BURNABLE[fuel[i]] === 0) return false;
    state[i] = CellState.Burning;
    burnTimer[i] = this.burnTicksByCode[fuel[i]];
    ignitionTick[i] = this.tick;
    this.burning.push(i);
    this.proposalTargets.push(i);
    this.emit();
    return true;
  }

  /**
   * Advance a frozen frontier in two proposal phases. Local and ember results
   * are committed together, so source/neighbor traversal can never select a
   * winner and a new ignition cannot spread until the following tick.
   */
  step(): TickStats {
    if (!this.runnable) return this.stats();
    const { grid, tuning } = this;
    const { state, fuel, burnTimer, ignitionTick } = grid;
    const dirs = grid.dirs;
    const field = this.environmentField;
    field.resolveTick(this.tick * tuning.minutesPerTick);
    const ctx = this.ctx;
    ctx.tick = this.tick;
    ctx.windTowardE = 0;
    ctx.windTowardN = 1;
    this.proposalTargets.length = 0;
    this.retiredCellsBuf.length = 0;
    this.crownChangedBuf.length = 0;
    if (this.burning.length === 0) {
      this.sampleGridCenter(this.env);
      this.lastIgnited = 0;
      return this.stats();
    }

    this.frontier.length = 0;
    for (const source of this.burning) this.frontier.push(source);
    this.emberFrontier.length = 0;
    for (const source of this.frontier) this.emberFrontier.push(source);
    this.emberFrontier.sort(NUMERIC_ASCENDING);
    this.localProposal.fill(0);
    this.emberProposal.fill(0);
    this.emberSourceProposal.fill(-1);
    this.localSourceProposal.fill(-1);
    let representativeRisk = -1;
    let representativeSource = -1;
    const spottingActive = this.spottingEnabled && this.spottingStatus === 'ready';

    // Preserve the established active-front sampling sequence for local spread.
    // Cache every source once so the deterministic ember phase can use its
    // sorted frozen frontier without a second environment-field read.
    for (const from of this.frontier) {
      const row = grid.rowOf(from);
      const col = grid.colOf(from);
      const lat = grid.bbox.north - ((row + .5) / grid.rows) * (grid.bbox.north - grid.bbox.south);
      const lng = grid.bbox.west + ((col + .5) / grid.cols) * (grid.bbox.east - grid.bbox.west);
      field.sampleInto(lat, lng, this.localEnv);
      this.prepareSourceWind(ctx);
      this.sourceWindSpeed[from] = this.localEnv.windSpeedMps;
      this.sourceWindFrom[from] = this.localEnv.windFromDeg;
      this.sourceHumidity[from] = this.localEnv.relHumidityPct;
      this.sourceAirTemp[from] = this.localEnv.airTempC;
      this.sourceWindTowardE[from] = ctx.windTowardE;
      this.sourceWindTowardN[from] = ctx.windTowardN;
      const sourceRisk = computeRiskScore(this.localEnv);
      if (sourceRisk > representativeRisk || (sourceRisk === representativeRisk && (representativeSource < 0 || from < representativeSource))) {
        representativeRisk = sourceRisk;
        representativeSource = from;
        this.copyEnvironment(this.localEnv, this.env);
        this.representativeSample = 'active-front';
      }

      // Phase 1: all ordinary eight-neighbor proposals from the tick-start state.
      for (let d = 0; d < dirs.length; d++) {
        const dir = dirs[d]!;
        const nr = row + dir.dr;
        const nc = col + dir.dc;
        if (!grid.inBounds(nr, nc)) continue;
        const to = nr * grid.cols + nc;
        if (state[to] !== CellState.Fuel || FUEL_BURNABLE[fuel[to]] === 0) continue;
        const rosEff = rothermelSpreadRateMPerMin(
          fuel[to],
          grid.deadFuelMoisture1hPct[to] as DeadFuelMoisturePct,
          grid.deadFuelMoisture10hPct[to] as DeadFuelMoisturePct,
          grid.deadFuelMoisture100hPct[to] as DeadFuelMoisturePct,
          midflameWindSpeedMps(fuel[to], this.localEnv.windSpeedMps),
          ctx.windTowardE, ctx.windTowardN, this.slopeGrade[from], this.slopeTowardE[from], this.slopeTowardN[from], dir.ue, dir.un,
        );
        if (!(rosEff > 0)) continue;
        let probability = (tuning.spreadScale * tuning.minutesPerTick * rosEff * this.registry.combined(ctx, from, to, dir)) / (dir.distM * CA_GEOMETRY_FACTOR);
        if (probability > tuning.maxSpreadProb) probability = tuning.maxSpreadProb;
        // Disabled/unavailable spotting must remain byte-for-byte on the pre-T6
        // sequential local stream. Active spotting uses addressed values so its
        // frozen two-phase result is independent of frontier/neighbor ordering.
        const localRandom = spottingActive
          ? mulberry32At(deriveSeed(deriveSeed(grid.simSeed, this.tick + 1), (from * grid.size + to) >>> 0))
          : this.rng();
        if (localRandom < probability) {
          if (this.localProposal[to] === 0 && this.emberProposal[to] === 0) this.proposalTargets.push(to);
          this.localProposal[to] = 1;
          if (this.localSourceProposal[to] < 0 || from < this.localSourceProposal[to]) this.localSourceProposal[to] = from;
        }
      }
    }

    // Phase 2: observational crown-initiation classification. Every source is
    // visited in sorted frozen-frontier order, and the typed source/ring
    // diagnostics never participate in local or nonlocal proposal commits.
    for (const from of this.emberFrontier) {
      this.localEnv.windSpeedMps = this.sourceWindSpeed[from]!;
      this.localEnv.windFromDeg = this.sourceWindFrom[from]!;
      this.localEnv.relHumidityPct = this.sourceHumidity[from]!;
      this.localEnv.airTempC = this.sourceAirTemp[from]!;
      ctx.windTowardE = this.sourceWindTowardE[from]!;
      ctx.windTowardN = this.sourceWindTowardN[from]!;
      const sourceRosMPerMin = rothermelSpreadRateMPerMin(
        fuel[from],
        grid.deadFuelMoisture1hPct[from] as DeadFuelMoisturePct,
        grid.deadFuelMoisture10hPct[from] as DeadFuelMoisturePct,
        grid.deadFuelMoisture100hPct[from] as DeadFuelMoisturePct,
        midflameWindSpeedMps(fuel[from], this.localEnv.windSpeedMps),
        ctx.windTowardE, ctx.windTowardN,
        this.slopeGrade[from], this.slopeTowardE[from], this.slopeTowardN[from],
        ctx.windTowardE, ctx.windTowardN,
      );
      const intensityMWPerM = byramFirelineIntensityMWPerM(
        fuel[from],
        grid.deadFuelMoisture1hPct[from] as DeadFuelMoisturePct,
        grid.deadFuelMoisture10hPct[from] as DeadFuelMoisturePct,
        grid.deadFuelMoisture100hPct[from] as DeadFuelMoisturePct,
        sourceRosMPerMin,
      );
      this.sourceByramIntensityMWPerM[from] = intensityMWPerM;
      // Write-once persistence (T14): the exact wind-aligned head-fire ROS
      // and Byram intensity crown/ember diagnostics already trust, stored
      // for the FIRST source tick only. NaN is the "never evaluated" sentinel
      // (see grid.ts) so a later re-evaluation of an already-burning cell
      // never overwrites it. RNG-neutral: two typed-array stores, no RNG use.
      if (Number.isNaN(grid.headFireRosMPerMin[from])) {
        grid.headFireRosMPerMin[from] = sourceRosMPerMin;
        grid.firelineIntensityMWPerM[from] = intensityMWPerM;
      }
      classifyCrownInitiationInto(
        this.crownThresholdResult,
        grid.canopyBaseHeightM[from],
        intensityMWPerM,
        this.crownStatus === 'ready',
      );
      if (grid.crownClassification[from] !== this.crownThresholdResult.classification) this.crownChangedBuf.push(from);
      grid.crownClassification[from] = this.crownThresholdResult.classification;
      grid.crownDiagnosticReason[from] = this.crownThresholdResult.reason;
      grid.crownSourceCell[from] = from;
      grid.crownEvaluationTick[from] = this.tick;
      this.crownEvents.push(
        this.tick,
        from,
        grid.canopyBaseHeightM[from],
        intensityMWPerM,
        this.crownThresholdResult.criticalIntensityKWPerM,
        this.crownThresholdResult.classification,
        this.crownThresholdResult.reason,
      );
    }

    // Phase 3: research-only nonlocal candidates. A sorted, frozen source
    // order and source-addressed ember stream make this independent of local
    // traversal while using the exact local sample and source intensity above.
    if (spottingActive) for (const from of this.emberFrontier) {
      const row = grid.rowOf(from);
      const col = grid.colOf(from);
      this.localEnv.windSpeedMps = this.sourceWindSpeed[from]!;
      this.localEnv.windFromDeg = this.sourceWindFrom[from]!;
      this.localEnv.relHumidityPct = this.sourceHumidity[from]!;
      this.localEnv.airTempC = this.sourceAirTemp[from]!;
      ctx.windTowardE = this.sourceWindTowardE[from]!;
      ctx.windTowardN = this.sourceWindTowardN[from]!;
      if (!isDouglasFirEligibleEvt(grid.evt[from])) {
        this.emberEvents.push(this.tick, from, -1, 0, 0, this.localEnv.windSpeedMps, grid.evt[from]!, EmberCalibrationProvenanceCode.Uncalibrated, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.UncalibratedSource);
        continue;
      }
      const windMps = this.localEnv.windSpeedMps;
      if (!(windMps > .01) || !Number.isFinite(windMps)) {
        this.emberEvents.push(this.tick, from, -1, 0, 0, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.NoUsableWind);
        continue;
      }
      const intensity = this.sourceByramIntensityMWPerM[from]!;
      if (!(intensity > 0) || !Number.isFinite(intensity)) {
        this.emberEvents.push(this.tick, from, -1, 0, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.InvalidIntensity);
        continue;
      }
      const albiniApproximation = approximateAlbiniSurfaceFuelModelForFbfm40(fuel[from]);
      if (!albiniApproximation) {
        this.emberEvents.push(this.tick, from, -1, 0, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.AlbiniOutsideDomain);
        continue;
      }
      const dmaxM = albiniMaximumDistanceM(intensity, windMps, albiniApproximation.model);
      if (!(dmaxM > 0) || !Number.isFinite(dmaxM)) {
        this.emberEvents.push(this.tick, from, -1, 0, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.InvalidAlbiniDistance, albiniApproximation.modelCode);
        continue;
      }
      const parameters = randomFrontParameters(intensity, windMps);
      if (!parameters) {
        this.emberEvents.push(this.tick, from, -1, 0, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.InvalidRandomFrontParameters, albiniApproximation.modelCode);
        continue;
      }
      this.emberRng.reseed(deriveSeed(deriveSeed(grid.simSeed, 0x454d4245), ((this.tick + 1) * grid.size + from) >>> 0));
      const count = samplePoisson(expectedEmberCandidates(intensity, grid.cellSizeM, tuning.minutesPerTick * 60), this.emberRng.next);
      for (let candidate = 0; candidate < count; candidate++) {
        const distanceM = sampleConditionalRandomFrontDistanceM(parameters, dmaxM, this.emberRng.next);
        if (distanceM === null) {
          this.emberEvents.push(this.tick, from, -1, 0, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.InvalidRandomFrontParameters, albiniApproximation.modelCode);
          continue;
        }
        const landingRow = row - Math.round((distanceM * ctx.windTowardN) / grid.cellSizeM);
        const landingCol = col + Math.round((distanceM * ctx.windTowardE) / grid.cellSizeM);
        if (!grid.inBounds(landingRow, landingCol)) {
          this.emberEvents.push(this.tick, from, -1, distanceM, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.OutsideGrid, albiniApproximation.modelCode);
          continue;
        }
        const to = grid.idx(landingRow, landingCol);
        if (state[to] !== CellState.Fuel || FUEL_BURNABLE[fuel[to]] === 0) {
          this.emberEvents.push(this.tick, from, to, distanceM, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.UnreceptiveTarget, albiniApproximation.modelCode);
          continue;
        }
        const landingGate = this.registry.combinedLanding(ctx, from, to);
        if (!(landingGate > 0) || this.emberRng.next() >= Math.min(1, landingGate)) {
          this.emberEvents.push(this.tick, from, to, distanceM, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Rejected, EmberDiagnosticReasonCode.LandingGateRejected, albiniApproximation.modelCode);
          continue;
        }
        if (this.localProposal[to] === 0 && this.emberProposal[to] === 0) this.proposalTargets.push(to);
        this.emberProposal[to] = 1;
        if (this.emberSourceProposal[to] < 0 || from < this.emberSourceProposal[to]) this.emberSourceProposal[to] = from;
        this.emberEvents.push(this.tick, from, to, distanceM, intensity, windMps, grid.evt[from]!, EmberCalibrationProvenanceCode.GroupLevelEligibility, EmberEventOutcome.Ignited, EmberDiagnosticReasonCode.Ignited, albiniApproximation.modelCode);
      }
    }

    this.proposalTargets.sort(NUMERIC_ASCENDING);
    this.nextBurning.length = 0;
    for (const source of this.frontier) {
      if (--burnTimer[source] <= 0) {
        state[source] = CellState.Burned;
        this.burnedCount++;
        this.retiredCellsBuf.push(source);
      } else this.nextBurning.push(source);
    }
    for (const to of this.proposalTargets) {
      if (state[to] !== CellState.Fuel) continue;
      state[to] = CellState.Burning;
      burnTimer[to] = this.burnTicksByCode[fuel[to]];
      ignitionTick[to] = this.tick;
      grid.ignitionAttribution[to] = this.localProposal[to] | (this.emberProposal[to] << 1);
      grid.emberSourceCell[to] = this.emberProposal[to] ? this.emberSourceProposal[to] : -1;
      grid.localSourceCell[to] = this.localProposal[to] ? this.localSourceProposal[to] : -1;
      this.nextBurning.push(to);
    }
    this.burning = this.nextBurning;
    this.lastIgnited = this.proposalTargets.length;
    this.tick++;
    if (this.burning.length === 0) this.sampleGridCenter(this.env);
    const stats = this.stats();
    this.emit(stats);
    return stats;
  }

  /** Extinguish all fire and reset the clock; terrain layers are kept. */
  resetFires(): void {
    if (!this.runnable) return;
    const { state, burnTimer, ignitionTick } = this.grid;
    state.fill(CellState.Fuel);
    burnTimer.fill(0);
    ignitionTick.fill(-1);
    this.grid.ignitionAttribution.fill(0);
    this.grid.emberSourceCell.fill(-1);
    this.grid.localSourceCell.fill(-1);
    this.grid.headFireRosMPerMin.fill(Number.NaN);
    this.grid.firelineIntensityMWPerM.fill(Number.NaN);
    this.emberEvents.clear();
    this.grid.crownClassification.fill(0);
    this.grid.crownDiagnosticReason.fill(0);
    this.grid.crownSourceCell.fill(-1);
    this.grid.crownEvaluationTick.fill(-1);
    this.crownEvents.clear();
    this.burning = [];
    this.burnedCount = 0;
    this.lastIgnited = 0;
    this.tick = 0;
    this.rng = mulberry32(deriveSeed(this.grid.simSeed, 0));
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
