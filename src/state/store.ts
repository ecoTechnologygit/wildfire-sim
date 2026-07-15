import { create } from 'zustand';
import { SimulationEngine } from '../engine/engine';
import { bboxFromCenter, gridConfigFromBBox } from '../engine/grid';
import { computeRisk, type RiskIndex } from '../engine/risk';
import { landfireFuel, type FuelDataStatus } from '../engine/data/landfire';
import { landfireEvt, type EvtDataStatus } from '../engine/data/landfireEvt';
import { usgs3depElevation, type ElevationDataStatus } from '../engine/data/usgs3dep';
import { liveDeadFuelMoisture, type MoistureDataStatus } from '../engine/data/liveDeadFuelMoisture';
import { IndexedDbMoistureSnapshotStore, type MoistureLivePolicy, type MoistureManifest } from '../engine/data/moistureStorage';
import { fetchOpenMeteoField } from '../engine/data/openMeteo';
import type { SourceMode } from '../engine/data/providers';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE, type EmberEvent } from '../engine/spotting';
import { ConstantEnvironmentField, DEFAULT_ENV, type BBox, type EnvironmentState, type GridConfig, type TickStats } from '../engine/types';
import { buildElevationColorScale, type ElevationColorScale } from '../ui/elevationLayer';
import type { MoistureClass } from '../ui/moistureLayer';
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
  sourceMode: SourceMode | EngineStatus;
  enabled: boolean;
  weight: number;
}

export type EnvironmentMode = 'manual' | 'live';
export type WeatherStatus = 'idle' | 'loading' | 'live' | 'error';
export type EngineStatus = 'loading' | 'ready' | 'error';
export type DisplayMode = 'base' | 'fuel' | 'elevation' | 'moisture';

export interface SimStore {
  running: boolean;
  speedTps: number;
  stats: TickStats;
  env: EnvironmentState;
  risk: RiskIndex;
  environmentMode: EnvironmentMode;
  weatherStatus: WeatherStatus;
  weatherError: string | null;
  weatherSampleLabel: 'ACTIVE-FRONT MAX' | 'GRID CENTER';
  factors: FactorView[];
  gridInfo: GridInfo;
  spreadScale: number;
  fuelData: FuelDataStatus;
  elevationData: ElevationDataStatus;
  engineStatus: EngineStatus;
  engineDetail: string;
  elevationScale: ElevationColorScale | null;
  minutesPerTick: number;
  displayMode: DisplayMode;
  moistureClass: MoistureClass;
  moistureData: MoistureDataStatus;
  moistureLivePolicy: MoistureLivePolicy;
  moistureSnapshots: readonly MoistureManifest[];
  spottingEnabled: boolean;
  spottingData: EvtDataStatus;
  spottingTransportDisclosure: 'RESEARCH-ONLY · SPHERICAL-PROXY';
  spottingAlbiniApproximationDisclosure: typeof FBFM40_ALBINI_APPROXIMATION_DISCLOSURE;
  emberEvents: readonly EmberEvent[];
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
  setDisplayMode(mode: DisplayMode): void;
  setMoistureClass(moistureClass: MoistureClass): void;
  setSpottingEnabled(enabled: boolean): void;
  refreshMoistureSnapshots(): Promise<void>;
  replayMoistureSnapshot(id: string): void;
  setMoistureLivePolicy(policy: MoistureLivePolicy): void;
  deleteMoistureSnapshot(id: string): Promise<void>;
  setViewBbox(bbox: BBox): void;
  igniteAtLngLat(lng: number, lat: number): void;
  rerollSeed(): void;
  captureViewArea(): void;
  retryElevation(): void;
}

const DEFAULT_SEED = 1409;
const DEFAULT_CONFIG = gridConfigFromBBox(bboxFromCenter(39.762, -121.605, 12_000), DEFAULT_SEED);
const INITIAL_FUEL: FuelDataStatus = { mode: 'loading', detail: 'Fetching LANDFIRE FBFM40…' };
const INITIAL_ELEVATION: ElevationDataStatus = { mode: 'loading', detail: 'Fetching mandatory USGS 3DEP Bare Earth elevation…' };
const INITIAL_MOISTURE: MoistureDataStatus = { mode: 'loading', detail: 'Fetching mandatory live dead-fuel moisture…', replay: false, snapshotId: null };
const INITIAL_SPOTTING: EvtDataStatus = { mode: 'loading', detail: 'Fetching mandatory LF2024 EVT eligibility…', eligibleCells: 0, uncalibratedCells: 0 };

let unsubTick: (() => void) | null = null;
let timer: number | null = null;
let engineToken = 0;
let storeCreated = false;
let fuelStatus: FuelDataStatus = INITIAL_FUEL;
let elevationStatus: ElevationDataStatus = INITIAL_ELEVATION;
let moistureStatus: MoistureDataStatus = INITIAL_MOISTURE;
let spottingStatus: EvtDataStatus = INITIAL_SPOTTING;
const moistureStorage = new IndexedDbMoistureSnapshotStore();
let weatherToken = 0;
let moistureLivePolicy: MoistureLivePolicy = 'verified';

function stopTimer(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

function factorViews(e: SimulationEngine, environmentMode: EnvironmentMode): FactorView[] {
  return e.registry.list().map((slot) => ({
    id: slot.factor.id,
    label: slot.factor.label,
    description: slot.factor.description,
    sourceName: slot.factor.source.name,
    sourceMode:
      slot.factor.id === 'wind' || slot.factor.id === 'moisture'
        ? environmentMode
        : slot.factor.id === 'slope' && e.readiness !== 'ready'
          ? e.readiness
          : slot.factor.source.mode,
    enabled: slot.enabled,
    weight: slot.weight,
  }));
}

function gridInfoOf(e: SimulationEngine): GridInfo {
  const grid = e.grid;
  return { rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, seed: grid.seed, bbox: grid.bbox };
}

function buildEngine(config: GridConfig, previous?: SimulationEngine, replayId?: string): SimulationEngine {
  const overrides: Record<string, { enabled: boolean; weight: number }> = {};
  if (previous) {
    for (const slot of previous.registry.list()) {
      overrides[slot.factor.id] = { enabled: slot.enabled, weight: slot.weight };
    }
  }
  const token = ++engineToken;
  fuelStatus = INITIAL_FUEL;
  elevationStatus = INITIAL_ELEVATION;
  moistureStatus = { ...INITIAL_MOISTURE, replay: Boolean(replayId), snapshotId: replayId ?? null };
  spottingStatus = INITIAL_SPOTTING;
  const onFuelStatus = (status: FuelDataStatus) => {
    if (token !== engineToken) return;
    fuelStatus = status;
    if (!storeCreated) return;
    useSimStore.setState({ fuelData: status });
  };
  const onElevationStatus = (status: ElevationDataStatus) => {
    if (token !== engineToken) return;
    elevationStatus = status;
    if (!storeCreated) return;
    useSimStore.setState({ elevationData: status });
  };
  const onMoistureStatus = (status: MoistureDataStatus) => {
    if (token !== engineToken) return;
    moistureStatus = status;
    if (!storeCreated) return;
    useSimStore.setState({ moistureData: status });
  };
  const onSpottingStatus = (status: EvtDataStatus) => {
    if (token !== engineToken) return;
    spottingStatus = status;
    if (!storeCreated) return;
    useSimStore.setState({ spottingData: status });
  };
  previous?.dispose();
  return new SimulationEngine({
    grid: config,
    factors: [],
    providers: {
      elevation: usgs3depElevation(onElevationStatus),
      fuel: landfireFuel(onFuelStatus),
      deadFuelMoisture: liveDeadFuelMoisture({ replayId, livePolicy: moistureLivePolicy, storage: moistureStorage, onStatus: onMoistureStatus }),
      spottingEligibility: landfireEvt(onSpottingStatus),
    },
    environmentField: new ConstantEnvironmentField(previous ? { ...previous.env } : DEFAULT_ENV),
    tuning: previous
      ? { spreadScale: previous.tuning.spreadScale, maxSpreadProb: previous.tuning.maxSpreadProb }
      : undefined,
    factorOverrides: previous ? overrides : undefined,
    spottingEnabled: previous?.spottingEnabled ?? false,
  });
}

let engine = buildEngine(DEFAULT_CONFIG);

export function getEngine(): SimulationEngine {
  return engine;
}

function wireReady(target: SimulationEngine, token: number): void {
  target.ready.then(
    () => {
      if (token !== engineToken || target !== engine) return;
      const elevationScale = buildElevationColorScale(target.grid.elevation);
      useSimStore.setState({
        engineStatus: 'ready',
        engineDetail: 'All configured providers settled · simulation ready',
        elevationData: elevationStatus,
        fuelData: fuelStatus,
        elevationScale,
        moistureData: moistureStatus,
        factors: factorViews(target, useSimStore.getState().environmentMode),
        spottingData: spottingStatus,
      });
      void moistureStorage.list().then((moistureSnapshots) => {
        if (token === engineToken && target === engine) useSimStore.setState({ moistureSnapshots });
      }).catch(() => undefined);
      simEvents.emit('invalidate');
    },
    (error) => {
      if (token !== engineToken || target !== engine) return;
      stopTimer();
      useSimStore.setState({
        running: false,
        engineStatus: 'error',
        engineDetail: error instanceof Error ? error.message : String(error),
        elevationData: elevationStatus,
        fuelData: fuelStatus,
        moistureData: moistureStatus.mode === 'loading'
          ? { mode: 'error', detail: error instanceof Error ? error.message : String(error), replay: Boolean(moistureStatus.replay), snapshotId: moistureStatus.snapshotId }
          : moistureStatus,
        elevationScale: null,
        spottingData: spottingStatus,
      });
      simEvents.emit('invalidate');
    },
  );
}

export const useSimStore = create<SimStore>()((set, get) => {
  const startTimer = () => {
    stopTimer();
    const target = engine;
    timer = window.setInterval(() => {
      if (target !== engine || get().engineStatus !== 'ready') {
        stopTimer();
        if (get().running) set({ running: false });
        return;
      }
      target.step();
    }, Math.max(25, 1000 / get().speedTps));
  };
  const rebuild = (config: GridConfig, replayId?: string) => {
    get().pause();
    weatherToken++;
    const previous = engine;
    engine = buildEngine(config, previous, replayId);
    const token = engineToken;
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
      elevationData: elevationStatus,
      moistureData: moistureStatus,
      engineStatus: 'loading',
      engineDetail: 'Waiting for elevation, fuel, moisture, and factor preparation…',
      elevationScale: null,
      minutesPerTick: engine.tuning.minutesPerTick,
      spottingEnabled: engine.spottingEnabled,
      spottingData: spottingStatus,
      spottingAlbiniApproximationDisclosure: engine.spottingAlbiniApproximationDisclosure,
      emberEvents: engine.emberEvents.entries(),
    });
    // Replay preserves target geometry, so defer its sole full repaint until
    // retained moisture has been reconstructed. Emitting grid here would upload
    // an intermediate empty raster and wireReady would upload it again.
    if (!replayId) simEvents.emit('grid');
    wireReady(engine, token);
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
    elevationData: elevationStatus,
    engineStatus: 'loading',
    engineDetail: 'Waiting for elevation, fuel, moisture, and factor preparation…',
    elevationScale: null,
    minutesPerTick: engine.tuning.minutesPerTick,
    displayMode: 'fuel',
    moistureClass: '1h',
    moistureData: moistureStatus,
    moistureLivePolicy,
    moistureSnapshots: [],
    viewBbox: engine.grid.bbox,
    spottingEnabled: engine.spottingEnabled,
    spottingData: spottingStatus,
    spottingTransportDisclosure: engine.spottingDisclosure,
    spottingAlbiniApproximationDisclosure: engine.spottingAlbiniApproximationDisclosure,
    emberEvents: engine.emberEvents.entries(),

    play() {
      if (get().engineStatus !== 'ready' || get().running) return;
      set({ running: true });
      startTimer();
    },
    pause() {
      stopTimer();
      if (get().running) set({ running: false });
    },
    toggleRun() {
      if (get().engineStatus !== 'ready') return;
      get().running ? get().pause() : get().play();
    },
    stepOnce() {
      if (get().engineStatus !== 'ready') return;
      engine.step();
    },
    resetFires() {
      get().pause();
      engine.resetFires();
      simEvents.emit('invalidate');
    },
    setSpeed(tps) {
      set({ speedTps: tps });
      if (get().running && get().engineStatus === 'ready') startTimer();
    },
    setEnvField(patch) {
      weatherToken++;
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
        set({ weatherStatus: 'error', weatherError: error instanceof Error ? error.message : 'Open-Meteo request failed' });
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
    setDisplayMode(mode) {
      if ((mode === 'elevation' || mode === 'moisture') && get().engineStatus !== 'ready' && get().displayMode !== mode) return;
      if (mode === get().displayMode) return;
      set({ displayMode: mode });
      simEvents.emit('invalidate');
    },
    setMoistureClass(moistureClass) {
      if (moistureClass === get().moistureClass) return;
      set({ moistureClass });
      simEvents.emit('invalidate');
    },
    setMoistureLivePolicy(policy) {
      if (policy === moistureLivePolicy) return;
      moistureLivePolicy = policy;
      set({ moistureLivePolicy: policy });
      rebuild(gridConfigFromBBox(engine.grid.bbox, engine.grid.seed, engine.grid.cols));
    },
    setSpottingEnabled(enabled) {
      engine.setSpottingEnabled(enabled);
      set({ spottingEnabled: enabled });
    },
    async refreshMoistureSnapshots() {
      try {
        set({ moistureSnapshots: await moistureStorage.list() });
      } catch {
        set({ moistureSnapshots: [] });
      }
    },
    replayMoistureSnapshot(id) {
      rebuild(gridConfigFromBBox(engine.grid.bbox, engine.grid.seed, engine.grid.cols), id);
    },
    async deleteMoistureSnapshot(id) {
      await moistureStorage.delete(id);
      set({ moistureSnapshots: await moistureStorage.list() });
    },
    setViewBbox(bbox) {
      set({ viewBbox: bbox });
    },
    igniteAtLngLat(lng, lat) {
      if (get().engineStatus !== 'ready') return;
      const cell = engine.grid.lngLatToCell(lng, lat);
      if (cell) engine.ignite(cell.row, cell.col);
    },
    rerollSeed() {
      const seed = (Math.random() * 0x7fffffff) | 0;
      rebuild(gridConfigFromBBox(engine.grid.bbox, seed, engine.grid.cols));
    },
    captureViewArea() {
      const bbox = get().viewBbox;
      if (bbox) rebuild(gridConfigFromBBox(bbox, engine.grid.seed));
    },
    retryElevation() {
      rebuild(gridConfigFromBBox(engine.grid.bbox, engine.grid.seed, engine.grid.cols));
    },
  };
});

function wireTick(): void {
  unsubTick?.();
  const target = engine;
  unsubTick = target.onTick((stats) => {
    if (target !== engine || target.readiness !== 'ready') return;
    const env = { ...target.env };
    useSimStore.setState({
      stats,
      env,
      risk: computeRisk(env),
      weatherSampleLabel: target.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER',
      emberEvents: target.emberEvents.entries(),
    });
    simEvents.emit('paint');
    const state = useSimStore.getState();
    if (state.running && stats.burningCount === 0 && stats.tick > 0) state.pause();
  });
}

storeCreated = true;
wireTick();
wireReady(engine, engineToken);
