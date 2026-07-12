import { create } from 'zustand';
import { SimulationEngine } from '../engine/engine';
import { defaultFactors } from '../engine/factors/index';
import { bboxFromCenter, gridConfigFromBBox } from '../engine/grid';
import { computeRisk, type RiskIndex } from '../engine/risk';
import { landfireFuel, type FuelDataStatus } from '../engine/data/landfire';
import { syntheticElevation, zeroMoisture } from '../engine/data/synthetic';
import { fetchOpenMeteoField } from '../engine/data/openMeteo';
import type { SourceMode } from '../engine/data/providers';
import { ConstantEnvironmentField, DEFAULT_ENV, type BBox, type EnvironmentState, type GridConfig, type TickStats } from '../engine/types';
import { simEvents } from './events';

export interface GridInfo {
  rows: number;
  cols: number;
  cellSizeM: number;
  seed: number;
  bbox: BBox;
}

export interface FactorView {
  id: string;
  label: string;
  description: string;
  sourceName: string;
  sourceMode: SourceMode;
  enabled: boolean;
  weight: number;
}

export type EnvironmentMode = 'manual' | 'live';
export type WeatherStatus = 'idle' | 'loading' | 'live' | 'error';

export interface SimStore {
  running: boolean;
  speedTps: number;
  stats: TickStats;
  env: EnvironmentState;
  risk: RiskIndex;
  environmentMode: EnvironmentMode;
  weatherStatus: WeatherStatus;
  weatherError: string | null;
  /** Meaning of the representative environment readout. */
  weatherSampleLabel: 'ACTIVE-FRONT MAX' | 'GRID CENTER';
  factors: FactorView[];
  gridInfo: GridInfo;
  spreadScale: number;
  /** Provenance of the fuel layer: LANDFIRE live, loading, or synthetic fallback. */
  fuelData: FuelDataStatus;
  /** Simulated minutes per tick (derived from cell size; display-only). */
  minutesPerTick: number;
  fuelOverlay: boolean;
  viewBbox: BBox | null;

  play(): void;
  pause(): void;
  toggleRun(): void;
  stepOnce(): void;
  resetFires(): void;
  setSpeed(tps: number): void;
  setEnvField(patch: Partial<EnvironmentState>): void;
  fetchLiveWeather(): Promise<void>;
  setFactorEnabled(id: string, enabled: boolean): void;
  setFactorWeight(id: string, weight: number): void;
  setSpreadScale(scale: number): void;
  setFuelOverlay(on: boolean): void;
  setViewBbox(bbox: BBox): void;
  igniteAtLngLat(lng: number, lat: number): void;
  rerollSeed(): void;
  captureViewArea(): void;
}

/** Default demo area: Sierra Nevada foothills near Paradise, CA. */
const DEFAULT_SEED = 1409;
const DEFAULT_CONFIG = gridConfigFromBBox(bboxFromCenter(39.762, -121.605, 12_000), DEFAULT_SEED);

let unsubTick: (() => void) | null = null;
let timer: number | null = null;
/** Increments per engine build; async fuel results for stale engines are dropped. */
let engineToken = 0;
let storeCreated = false;
let fuelStatus: FuelDataStatus = { mode: 'loading', detail: 'Fetching LANDFIRE FBFM40…' };
let weatherToken = 0;

let engine = buildEngine(DEFAULT_CONFIG);

function buildEngine(config: GridConfig, prev?: SimulationEngine): SimulationEngine {
  const overrides: Record<string, { enabled: boolean; weight: number }> = {};
  if (prev) {
    for (const s of prev.registry.list()) {
      overrides[s.factor.id] = { enabled: s.enabled, weight: s.weight };
    }
  }
  const token = ++engineToken;
  const onFuelStatus = (status: FuelDataStatus) => {
    if (token !== engineToken) return; // a newer grid superseded this fetch
    fuelStatus = status;
    if (!storeCreated) return; // initial synchronous 'loading' callback
    useSimStore.setState({ fuelData: status });
    if (status.mode === 'live') simEvents.emit('invalidate'); // real fuels landed: full repaint
  };
  return new SimulationEngine({
    grid: config,
    factors: defaultFactors(),
    providers: { elevation: syntheticElevation, fuel: landfireFuel(onFuelStatus), moisture: zeroMoisture },
    environmentField: new ConstantEnvironmentField(prev ? { ...prev.env } : DEFAULT_ENV),
    // minutesPerTick is intentionally NOT carried over: it derives from the
    // new grid's cell size (resolution-invariant rate of spread).
    tuning: prev
      ? { spreadScale: prev.tuning.spreadScale, maxSpreadProb: prev.tuning.maxSpreadProb }
      : undefined,
    factorOverrides: prev ? overrides : undefined,
  });
}

/** The renderer reads grid layers directly; never hold stale references. */
export function getEngine(): SimulationEngine {
  return engine;
}

function factorViews(e: SimulationEngine, environmentMode: EnvironmentMode): FactorView[] {
  return e.registry.list().map((s) => ({
    id: s.factor.id,
    label: s.factor.label,
    description: s.factor.description,
    sourceName: s.factor.source.name,
    sourceMode: s.factor.id === 'wind' || s.factor.id === 'moisture' ? environmentMode : s.factor.source.mode,
    enabled: s.enabled,
    weight: s.weight,
  }));
}

function gridInfoOf(e: SimulationEngine): GridInfo {
  const g = e.grid;
  return { rows: g.rows, cols: g.cols, cellSizeM: g.cellSizeM, seed: g.seed, bbox: g.bbox };
}

export const useSimStore = create<SimStore>()((set, get) => {
  const stopTimer = () => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
  const startTimer = () => {
    stopTimer();
    timer = window.setInterval(() => engine.step(), Math.max(25, 1000 / get().speedTps));
  };
  const rebuild = (config: GridConfig) => {
    get().pause();
    weatherToken++; // invalidates any in-flight weather response
    engine = buildEngine(config, engine);
    wireTick();
    const env = { ...engine.env };
    set({
      stats: engine.stats(),
      gridInfo: gridInfoOf(engine),
      factors: factorViews(engine, 'manual'),
      env,
      risk: computeRisk(env),
      environmentMode: 'manual',
      weatherStatus: 'idle',
      weatherError: null,
      weatherSampleLabel: 'GRID CENTER',
      spreadScale: engine.tuning.spreadScale,
      fuelData: fuelStatus,
      minutesPerTick: engine.tuning.minutesPerTick,
    });
    simEvents.emit('grid');
  };

  return {
    running: false,
    speedTps: 10,
    stats: engine.stats(),
    env: { ...engine.env },
    risk: computeRisk(engine.env),
    environmentMode: 'manual',
    weatherStatus: 'idle',
    weatherError: null,
    weatherSampleLabel: 'GRID CENTER',
    factors: factorViews(engine, 'manual'),
    gridInfo: gridInfoOf(engine),
    spreadScale: engine.tuning.spreadScale,
    fuelData: fuelStatus,
    minutesPerTick: engine.tuning.minutesPerTick,
    fuelOverlay: true,
    viewBbox: engine.grid.bbox,

    play() {
      if (get().running) return;
      set({ running: true });
      startTimer();
    },
    pause() {
      stopTimer();
      if (get().running) set({ running: false });
    },
    toggleRun() {
      get().running ? get().pause() : get().play();
    },
    stepOnce() {
      engine.step();
    },
    resetFires() {
      get().pause();
      engine.resetFires();
      simEvents.emit('invalidate'); // burned scars cleared → full repaint
    },
    setSpeed(tps) {
      set({ speedTps: tps });
      if (get().running) startTimer();
    },
    setEnvField(patch) {
      weatherToken++; // a user edit takes precedence over every older fetch
      const next = { ...get().env, ...patch };
      engine.setEnvironmentField(new ConstantEnvironmentField(next));
      set({
        env: { ...engine.env },
        risk: computeRisk(engine.env),
        environmentMode: 'manual',
        weatherStatus: 'idle',
        weatherError: null,
        weatherSampleLabel: engine.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER',
        factors: factorViews(engine, 'manual'),
      });
    },
    async fetchLiveWeather() {
      const requestToken = ++weatherToken;
      const targetEngine = engine;
      set({ weatherStatus: 'loading', weatherError: null });
      try {
        const field = await fetchOpenMeteoField(targetEngine.grid.bbox);
        if (requestToken !== weatherToken || targetEngine !== engine) return;
        targetEngine.setEnvironmentField(field);
        const env = { ...targetEngine.env };
        set({
          env,
          risk: computeRisk(env),
          environmentMode: 'live',
          weatherStatus: 'live',
          weatherError: null,
          weatherSampleLabel: targetEngine.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER',
          factors: factorViews(targetEngine, 'live'),
        });
      } catch (error) {
        if (requestToken !== weatherToken || targetEngine !== engine) return;
        set({
          weatherStatus: 'error',
          weatherError: error instanceof Error ? error.message : 'Open-Meteo request failed',
        });
      }
    },
    setFactorEnabled(id, enabled) {
      engine.registry.setEnabled(id, enabled);
      set({ factors: factorViews(engine, get().environmentMode) });
    },
    setFactorWeight(id, weight) {
      engine.registry.setWeight(id, weight);
      set({ factors: factorViews(engine, get().environmentMode) });
    },
    setSpreadScale(scale) {
      engine.tuning.spreadScale = scale;
      set({ spreadScale: scale });
    },
    setFuelOverlay(on) {
      set({ fuelOverlay: on });
      simEvents.emit('invalidate');
    },
    setViewBbox(bbox) {
      set({ viewBbox: bbox });
    },
    igniteAtLngLat(lng, lat) {
      const cell = engine.grid.lngLatToCell(lng, lat);
      if (!cell) return;
      engine.ignite(cell.row, cell.col);
    },
    rerollSeed() {
      const seed = (Math.random() * 0x7fffffff) | 0;
      rebuild(gridConfigFromBBox(engine.grid.bbox, seed, engine.grid.cols));
    },
    captureViewArea() {
      const bbox = get().viewBbox;
      if (!bbox) return;
      rebuild(gridConfigFromBBox(bbox, engine.grid.seed));
    },
  };
});

function wireTick(): void {
  unsubTick?.();
  unsubTick = engine.onTick((stats) => {
    const env = { ...engine.env };
    useSimStore.setState({
      stats,
      env,
      risk: computeRisk(env),
      weatherSampleLabel: engine.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER',
    });
    simEvents.emit('paint');
    const st = useSimStore.getState();
    if (st.running && stats.burningCount === 0 && stats.tick > 0) st.pause();
  });
}

storeCreated = true;
wireTick();
