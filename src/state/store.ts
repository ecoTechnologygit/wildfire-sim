import { create } from 'zustand';
import { SimulationEngine, type EnginePublicationLifecycle } from '../engine/engine';
import { bboxFromCenter, gridConfigFromBBox } from '../engine/grid';
import { computeRisk, type RiskIndex } from '../engine/risk';
import { landfireFuel, type FuelDataStatus } from '../engine/data/landfire';
import { landfireEvt, type EvtDataStatus } from '../engine/data/landfireEvt';
import { landfireCbh, type CbhDataStatus } from '../engine/data/landfireCbh';
import { usgs3depElevation, type ElevationDataStatus } from '../engine/data/usgs3dep';
import { liveDeadFuelMoisture, type MoistureDataStatus } from '../engine/data/liveDeadFuelMoisture';
import { IndexedDbMoistureSnapshotStore, type MoistureLivePolicy, type MoistureManifest } from '../engine/data/moistureStorage';
import { IndexedDbCompleteProfileStore, type CompleteProfile, type CompleteProfileConfiguration, type CompleteProfileManifest, type CompleteProfilePayloads, profileProviders } from '../engine/data/completeProfile';
import { fetchOpenMeteoField, OpenMeteoEnvironmentField } from '../engine/data/openMeteo';
import { copyPreparedProviderResult, ownPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type PreparedRawArtifact, type ProviderSet, type SourceMode } from '../engine/data/providers';
import { canonicalJson, ENGINE_IDENTITY, finalizeRunManifest, type NormalizedArtifactName, type RunArtifactIdentity, type RunManifest, type RunManifestDraft, type RunProviderProvenance } from '../engine/data/runManifest';
import { encodeWindSeries, exportRunBundle as encodeRunBundle, importRunBundle as decodeRunBundle, windFrameHash, type VerifiedRunBundle } from '../engine/data/runBundle';
import { decodeNormalizedWeather, encodeNormalizedWeather } from '../engine/data/weatherProfile';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE, type EmberEvent } from '../engine/spotting';
import { CROWN_INITIATION_DISCLOSURE, CROWN_MIXED_VINTAGE_PROVENANCE, type CrownThresholdEvent } from '../engine/crown';
import { TerrainWindEnvironmentField, type WindFieldMesh, type WindFieldSeries } from '../engine/data/windField';
import { preparedWindFieldProvider, WIND_FIELD_PROVIDER_ID, type TerrainWindCaptureInputs, type WindFieldProviderInput } from '../engine/data/windFieldProvider';
import { ConstantEnvironmentField, DEFAULT_ENV, DEFAULT_TUNING, REFERENCE_CELL_M, CellState, FUEL_BURNABLE } from '../engine/types';
import type { BBox, EnvironmentField, EnvironmentState, GridConfig, TickStats } from '../engine/types';
import { buildElevationColorScale, type ElevationColorScale } from '../ui/elevationLayer';
import type { MoistureClass } from '../ui/moistureLayer';
import { canonicalFireOutputsGeoJSON, fireOutputValuesAt, type FireOutputQuantity } from '../ui/fireOutputsLayer';
import { simEvents } from './events';
import { aggregateEnsembleMembers } from '../engine/ensemble/aggregate';
import { horizonPresetAvailability, horizonTicksFor, weatherCoverageMinutes, DEFAULT_HORIZON_MINUTES, DEFAULT_MEMBER_COUNT, MEMBER_COUNT_PRESETS, type HorizonPresetAvailability } from '../engine/ensemble/horizon';
import { deriveMemberSeeds } from '../engine/ensemble/seedSchedule';
import { assertEnsembleReplayGeneration, buildEnsembleManifest, parseEnsembleManifest, type EnsembleManifest } from '../engine/ensemble/manifest';
import type { ArrivalQuantile, EnsembleAggregate, EnsembleLayer, EnsembleScenario, EnsembleSnapshot } from '../engine/ensemble/types';
import { runEnsembleMembers } from '../engine/workers/ensembleWorker';
import {
  assertDetectionReplayGeneration, assertDetectionSnapshotCsvIntegrity, buildDetectionSnapshot,
  canonicalDetectionSnapshot, confirmDetections as resolveDetectionConfirm, filterFirmsRows, parseDetectionSnapshot, parseFirmsCsv,
  type DetectionCandidate, type DetectionFilters, type DetectionSnapshot, type DetectionUnburnableMarker, type FirmsDetectionRow, type FirmsMalformedRow,
} from '../engine/data/firmsDetections';
import { ADOPTED_CALIBRATION_MANIFEST } from '../engine/calibration/adoptedManifest';
import { LITERATURE_ORIGIN, MANUAL_ORIGIN, type ParameterOrigin } from '../engine/calibration/provenance';

export interface GridInfo { rows: number; cols: number; cellSizeM: number; seed: number; bbox: BBox }
export interface FactorView { id: string; label: string; description: string; sourceName: string; sourceMode: SourceMode | EngineStatus; enabled: boolean; weight: number; origin: ParameterOrigin }
export type EnvironmentMode = 'manual' | 'live';
export type WeatherStatus = 'idle' | 'loading' | 'live' | 'error';
/** `superseded` retains a prior visual run but blocks every state-advancing action. */
export type EngineStatus = 'loading' | 'ready' | 'error' | 'superseded';
export type InputProfileMode = 'live' | 'offline-fallback' | 'imported-replay';
export type DisplayMode = 'base' | 'fuel' | 'elevation' | 'moisture' | 'outputs';
export interface ManifestInputIdentity {
  readonly id: 'usgs-3dep-bare-earth' | 'landfire-lf2024-fbfm40' | 'gridmet-nbm-nelson' | 'landfire-lf2024-evt' | 'manual-environment' | 'open-meteo-forecast' | 'captured-environment';
  readonly mode: 'live' | 'captured' | 'manual';
  readonly validTimesMs: readonly number[];
}
export interface WeatherInput {
  readonly field: EnvironmentField;
  readonly identity: ManifestInputIdentity;
}
export interface TerrainWindSelection {
  readonly series: WindFieldSeries;
  /** Production selections carry raw trusted-decoder captures; the provider re-validates every source fail-closed before solving. */
  readonly capture?: TerrainWindCaptureInputs;
  readonly mesh?: WindFieldMesh;
  readonly solveOptions?: WindFieldProviderInput['solveOptions'];
  /** Replay-only stored provenance; production raw artifacts derive from the validated captures. */
  readonly rawArtifacts?: readonly PreparedRawArtifact[];
  readonly sourceUrl?: string;
}

export type AppMode = 'live' | 'ensemble' | 'detections';

export interface SimStore {
  running: boolean; speedTps: number; stats: TickStats; env: EnvironmentState; risk: RiskIndex;
  environmentMode: EnvironmentMode; weatherStatus: WeatherStatus; weatherError: string | null; weatherSampleLabel: 'ACTIVE-FRONT MAX' | 'GRID CENTER'; windFieldStatus: 'unavailable' | 'terrain-solved' | 'error'; windFieldDetail: string;
  factors: FactorView[]; gridInfo: GridInfo; spreadScale: number; spreadScaleOrigin: ParameterOrigin; factorOrigins: Readonly<Record<string, ParameterOrigin>>; fuelData: FuelDataStatus; elevationData: ElevationDataStatus;
  engineStatus: EngineStatus; engineDetail: string; inputProfile: InputProfileMode; runManifest: RunManifest | null;
  elevationScale: ElevationColorScale | null; minutesPerTick: number; displayMode: DisplayMode; moistureClass: MoistureClass;
  /** FIRE OUTPUTS mode (T14): active quantity sub-selector + the currently-hovered cell's exact values (null outside the mode / off-grid). */
  fireOutputQuantity: FireOutputQuantity;
  hoveredFireOutputCell: { row: number; col: number; values: Readonly<Record<FireOutputQuantity, number>> } | null;
  moistureData: MoistureDataStatus; moistureLivePolicy: MoistureLivePolicy; moistureSnapshots: readonly MoistureManifest[];
  completeProfiles: readonly CompleteProfileManifest[]; captureStatus: 'idle' | 'saving' | 'saved' | 'error'; captureDetail: string;
  archiveStatus: 'idle' | 'exporting' | 'exported' | 'importing' | 'imported' | 'error'; archiveDetail: string;
  spottingEnabled: boolean; spottingData: EvtDataStatus; spottingTransportDisclosure: 'RESEARCH-ONLY · SPHERICAL-PROXY';
  spottingAlbiniApproximationDisclosure: typeof FBFM40_ALBINI_APPROXIMATION_DISCLOSURE; emberEvents: readonly EmberEvent[]; viewBbox: BBox | null;
  crownData?: CbhDataStatus; crownEvents?: readonly CrownThresholdEvent[];
  crownDisclosure?: typeof CROWN_INITIATION_DISCLOSURE; crownMixedVintageProvenance?: typeof CROWN_MIXED_VINTAGE_PROVENANCE;
  /** Ensemble mode (T12): a dedicated scenario/aggregate view scoped to the published generation. */
  mode: AppMode;
  ensembleIgnitionCells: readonly number[];
  ensembleHorizonMinutes: number;
  ensembleMemberCount: number;
  ensembleHorizonPresets: readonly HorizonPresetAvailability[];
  ensembleStatus: 'idle' | 'running' | 'complete' | 'error';
  ensembleProgress: { completed: number; total: number } | null;
  ensembleError: string | null;
  ensembleAggregate: EnsembleAggregate | null;
  ensembleManifest: EnsembleManifest | null;
  ensembleLayer: EnsembleLayer;
  ensembleArrivalQuantile: ArrivalQuantile;
  /** Detections mode (T13): FIRMS CSV file-import, operator review, tick-0 ignition handoff — scoped to the published generation. */
  detectionFilters: DetectionFilters;
  detectionCandidates: readonly DetectionCandidate[];
  detectionRejectedRows: readonly number[];
  detectionMalformedCount: number;
  detectionExcludedCutoffCount: number;
  detectionExcludedLowConfidenceCount: number;
  detectionExcludedOobCount: number;
  detectionRowCount: number;
  detectionCsvByteLength: number;
  detectionStatus: 'idle' | 'parsing' | 'ready' | 'error';
  detectionError: string | null;
  detectionSnapshot: DetectionSnapshot | null;
  detectionConfirmSummary: string | null;
  detectionUnburnableMarkers: readonly DetectionUnburnableMarker[];
  play(): void; pause(): void; toggleRun(): void; stepOnce(): void; resetFires(): void; setSpeed(tps: number): void;
  setTerrainWindField(selection: TerrainWindSelection | null): void;
  setEnvField(patch: Partial<EnvironmentState>): void; fetchLiveWeather(): Promise<void>; setFactorEnabled(id: string, enabled: boolean): void;
  setFactorWeight(id: string, weight: number): void; setSpreadScale(scale: number): void; setDisplayMode(mode: DisplayMode): void;
  setMoistureClass(moistureClass: MoistureClass): void; setSpottingEnabled(enabled: boolean): void; refreshMoistureSnapshots(): Promise<void>;
  setFireOutputQuantity(quantity: FireOutputQuantity): void;
  setHoveredFireOutputsAtLngLat(lng: number, lat: number): void; clearHoveredFireOutputs(): void;
  exportFireOutputsGeoJSON(): string | null;
  replayMoistureSnapshot(id: string): void; setMoistureLivePolicy(policy: MoistureLivePolicy): void; deleteMoistureSnapshot(id: string): Promise<void>;
  refreshCompleteProfiles(): Promise<void>; saveCompleteOfflineProfile(): Promise<void>; retryLive(): void; retryOfflineFallback(profileId: string): void; cancelReplacement(): void;
  exportRunBundle(): Promise<Uint8Array | null>; importRunBundle(bytes: ArrayBuffer | Uint8Array): Promise<void>;
  setViewBbox(bbox: BBox): void; igniteAtLngLat(lng: number, lat: number): void; rerollSeed(): void; captureViewArea(): void; retryElevation(): void;
  enterEnsembleMode(): void; exitEnsembleMode(): void; toggleEnsembleIgnitionAtLngLat(lng: number, lat: number): void;
  setEnsembleHorizonMinutes(minutes: number): void; setEnsembleMemberCount(count: number): void;
  setEnsembleLayer(layer: EnsembleLayer): void; setEnsembleArrivalQuantile(quantile: ArrivalQuantile): void;
  runEnsemble(): Promise<void>; cancelEnsemble(): void;
  exportEnsembleManifest(): string | null; importEnsembleManifest(bytes: ArrayBuffer | Uint8Array): Promise<void>;
  enterDetectionsMode(): void; exitDetectionsMode(): void; importDetectionsCsv(bytes: ArrayBuffer | Uint8Array): Promise<void>;
  setDetectionCutoffMs(ms: number): void; setDetectionIncludeLowConfidence(include: boolean): void;
  toggleDetectionCandidate(rowIndex: number): void; confirmDetections(): Promise<void>;
  exportDetectionSnapshot(): string | null; importDetectionSnapshot(bytes: ArrayBuffer | Uint8Array): Promise<void>;
}

const DEFAULT_SEED = 1409;
const DEFAULT_CONFIG = gridConfigFromBBox(bboxFromCenter(39.762, -121.605, 12_000), DEFAULT_SEED);
const INITIAL_FUEL: FuelDataStatus = { mode: 'loading', detail: 'Fetching complete LANDFIRE FBFM40…' };
const INITIAL_ELEVATION: ElevationDataStatus = { mode: 'loading', detail: 'Fetching mandatory USGS 3DEP Bare Earth elevation…' };
const INITIAL_MOISTURE: MoistureDataStatus = { mode: 'loading', detail: 'Fetching mandatory live dead-fuel moisture…', replay: false, snapshotId: null };
interface GenerationSpec { readonly grid: GridConfig; readonly env: EnvironmentState; weather: WeatherInput; readonly terrainWind: TerrainWindSelection | null; readonly tuning: { spreadScale: number; maxSpreadProb: number; minutesPerTick: number }; readonly factorOverrides: Record<string, { enabled: boolean; weight: number }>; readonly spottingEnabled: boolean; readonly profile: InputProfileMode; readonly profileId: string | null; readonly importedBundle: VerifiedRunBundle | null }
interface GenerationPatch extends Partial<Pick<GenerationSpec, 'env' | 'weather' | 'terrainWind' | 'factorOverrides' | 'spottingEnabled'>> { readonly tuning?: Partial<GenerationSpec['tuning']> }
const INITIAL_SPOTTING: EvtDataStatus = { mode: 'loading', detail: 'Fetching mandatory LF2024 EVT eligibility…', eligibleCells: 0, uncalibratedCells: 0 };
const INITIAL_CROWN: CbhDataStatus = { mode: 'loading', detail: `Fetching mandatory LF2022 CBH · ${CROWN_MIXED_VINTAGE_PROVENANCE}…`, coveredBurnableCells: 0 };
const ARTIFACT_NAMES = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const satisfies readonly NormalizedArtifactName[];

type ArtifactName = typeof ARTIFACT_NAMES[number];
interface GenerationPublication extends EnginePublicationLifecycle { state: 'private' | 'published' | 'superseded' }
interface Generation { readonly id: number; readonly retainedGenerationId: number | null; readonly publication: GenerationPublication; engine: SimulationEngine; readonly spec: GenerationSpec; providers: ProviderSet; fuel: FuelDataStatus; elevation: ElevationDataStatus; moisture: MoistureDataStatus; spotting: EvtDataStatus; crown: CbhDataStatus; status: EngineStatus; manifest: RunManifest | null; artifactBytes: Readonly<Record<string, ArrayBuffer>> | null; providerResults: CompleteProfile['providerResults'] | null; profileInputs: CompleteProfileManifest['inputs'] | null; profileCapturedAtMs: number | null; resolvedTerrainWind: TerrainWindSelection | null; retainedWeather: PreparedProviderResult | null }

let timer: number | null = null;
let tickOff: (() => void) | null = null;
let nextGenerationId = 0;
let published: Generation | null = null;
let preparing: Generation | null = null;
let failed: Generation | null = null;
let storeCreated = false;
let generationCompletion: Promise<void> = Promise.resolve();
let moistureLivePolicy: MoistureLivePolicy = 'verified';
let weatherToken = 0;
/** Ensemble mode scopes to one published generation; a swap while in-mode invalidates the scenario (T12 decided). */
let ensembleGenerationId: number | null = null;
let ensembleAbort: AbortController | null = null;
/** Detections mode scopes to one published generation; a swap while in-mode invalidates the candidate set (T13 decided, mirrors T12). */
let detectionGenerationId: number | null = null;
let detectionParsedRows: readonly FirmsDetectionRow[] = [];
let detectionMalformedRows: readonly FirmsMalformedRow[] = [];
let detectionCsvText = '';
const moistureStorage = new IndexedDbMoistureSnapshotStore();
const profileStorage = new IndexedDbCompleteProfileStore();

function stopTimer(): void { if (timer !== null) { window.clearInterval(timer); timer = null; } }
function gridInfoOf(engine: SimulationEngine): GridInfo { const { grid } = engine; return { rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, seed: grid.seed, bbox: grid.bbox }; }
function factorViews(engine: SimulationEngine, environmentMode: EnvironmentMode, factorOrigins: Readonly<Record<string, ParameterOrigin>>): FactorView[] { return engine.registry.list().map((slot) => ({ id: slot.factor.id, label: slot.factor.label, description: slot.factor.description, sourceName: slot.factor.source.name, sourceMode: slot.factor.id === 'wind' || slot.factor.id === 'moisture' ? environmentMode : slot.factor.id === 'slope' && engine.readiness !== 'ready' ? engine.readiness : slot.factor.source.mode, enabled: slot.enabled, weight: slot.weight, origin: factorOrigins[slot.factor.id] ?? LITERATURE_ORIGIN })); }
/** Initial parameter provenance derived from the single T15 adoption constant — literature/empty when nothing is adopted. */
function initialParameterOrigins(): { spreadScaleOrigin: ParameterOrigin; factorOrigins: Record<string, ParameterOrigin> } {
  if (!ADOPTED_CALIBRATION_MANIFEST) return { spreadScaleOrigin: LITERATURE_ORIGIN, factorOrigins: {} };
  const fitted: ParameterOrigin = { kind: 'fitted', manifestId: ADOPTED_CALIBRATION_MANIFEST.id };
  const factorOrigins: Record<string, ParameterOrigin> = {};
  for (const key of Object.keys(ADOPTED_CALIBRATION_MANIFEST.candidate)) {
    if (key.startsWith('factorWeight:')) factorOrigins[key.slice('factorWeight:'.length)] = fitted;
  }
  return { spreadScaleOrigin: 'spreadScale' in ADOPTED_CALIBRATION_MANIFEST.candidate ? fitted : LITERATURE_ORIGIN, factorOrigins };
}
function factorOverrides(engine: SimulationEngine): Record<string, { enabled: boolean; weight: number }> { return Object.fromEntries(engine.registry.list().map((slot) => [slot.factor.id, { enabled: slot.enabled, weight: slot.weight }])); }
function configuration(spec: GenerationSpec, engine: SimulationEngine): CompleteProfileConfiguration { return { seed: engine.grid.seed, rows: engine.grid.rows, cols: engine.grid.cols, cellSizeM: engine.grid.cellSizeM, bbox: { ...engine.grid.bbox }, crs: 'EPSG:4326', environment: { ...spec.env }, tuning: { spreadScale: engine.tuning.spreadScale, maxSpreadProb: engine.tuning.maxSpreadProb, minutesPerTick: engine.tuning.minutesPerTick }, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled }; }
function expectedProfileConfiguration(spec: GenerationSpec): CompleteProfileConfiguration { return { seed: spec.grid.seed, rows: spec.grid.rows, cols: spec.grid.cols, cellSizeM: spec.grid.cellSizeM, bbox: { ...spec.grid.bbox }, crs: 'EPSG:4326', environment: { ...spec.env }, tuning: { ...spec.tuning }, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled }; }
function statusDetail(status: EngineStatus): string { return status === 'superseded' ? 'Preparing a private replacement; prior run is visual context only' : 'Waiting for complete declared inputs…'; }
function activeEngine(): SimulationEngine { const value = published ?? preparing ?? failed; if (!value) throw new Error('No simulation generation exists'); return value.engine; }
function interactive(): boolean { return published !== null && published.status === 'ready' && useSimStore.getState().engineStatus === 'ready'; }
function typedBytes(view: ArrayBufferView): ArrayBuffer { return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer; }
function profilePayloads(engine: SimulationEngine, weather: ArrayBuffer): CompleteProfilePayloads { const { grid } = engine; return { elevation: typedBytes(grid.elevation), fuel: typedBytes(grid.fuel), moisture1h: typedBytes(grid.deadFuelMoisture1hPct), moisture10h: typedBytes(grid.deadFuelMoisture10hPct), moisture100h: typedBytes(grid.deadFuelMoisture100hPct), evt: typedBytes(grid.evt), weather }; }
/** Frozen per-generation snapshot every member runs against — no network, no provider re-fetch (T12 constraints). */
function ensembleSnapshotFromGeneration(generation: Generation): EnsembleSnapshot {
  const { engine } = generation;
  const { grid } = engine;
  const weatherBytes = generation.artifactBytes?.['normalized/weather.json'];
  if (!weatherBytes) throw new Error('Published generation has no complete normalized weather snapshot.');
  return {
    rows: grid.rows,
    cols: grid.cols,
    cellSizeM: grid.cellSizeM,
    bbox: grid.bbox,
    seed: grid.seed,
    minutesPerTick: engine.tuning.minutesPerTick,
    spreadScale: engine.tuning.spreadScale,
    maxSpreadProb: engine.tuning.maxSpreadProb,
    spottingEnabled: engine.spottingEnabled,
    elevation: new Float32Array(grid.elevation),
    fuel: new Uint8Array(grid.fuel),
    moisture1h: new Float32Array(grid.deadFuelMoisture1hPct),
    moisture10h: new Float32Array(grid.deadFuelMoisture10hPct),
    moisture100h: new Float32Array(grid.deadFuelMoisture100hPct),
    evt: new Int16Array(grid.evt),
    weatherBytes,
    weatherProviderId: generation.spec.weather.identity.id,
    env: { ...generation.spec.env },
    ...(generation.resolvedTerrainWind ? { windSeries: generation.resolvedTerrainWind.series } : {}),
  };
}
function ensembleScenarioNow(ignitionCells: readonly number[], horizonMinutes: number, minutesPerTick: number): EnsembleScenario {
  return { ignitionCells: [...ignitionCells].sort((a, b) => a - b), horizonMinutes, horizonTicks: horizonTicksFor(horizonMinutes, minutesPerTick) };
}
/** A generation swap while in Ensemble mode invalidates the captured scenario (T12 decided) — never silently re-scopes to the new generation. */
function invalidateEnsembleOnGenerationSwap(newGenerationId: number): void {
  if (useSimStore.getState().mode !== 'ensemble' || ensembleGenerationId === newGenerationId) return;
  ensembleAbort?.abort();
  ensembleAbort = null;
  ensembleGenerationId = null;
  useSimStore.setState({
    mode: 'live', ensembleIgnitionCells: [], ensembleStatus: 'idle', ensembleProgress: null, ensembleAggregate: null, ensembleManifest: null,
    ensembleError: 'The published generation changed; the Ensemble scenario was cleared.',
  });
}
/** A generation swap while in Detections mode invalidates the candidate set (T13 decided, mirrors T12) — never silently re-scopes to the new generation. */
function invalidateDetectionsOnGenerationSwap(newGenerationId: number): void {
  if (useSimStore.getState().mode !== 'detections' || detectionGenerationId === newGenerationId) return;
  detectionGenerationId = null;
  detectionParsedRows = [];
  detectionMalformedRows = [];
  detectionCsvText = '';
  useSimStore.setState({
    mode: 'live', detectionCandidates: [], detectionRejectedRows: [], detectionStatus: 'idle',
    detectionError: 'The published generation changed; the Detections candidate set was cleared.',
  });
}
function weatherSample(field: EnvironmentField, bbox: BBox): EnvironmentState {
  const value: EnvironmentState = { ...DEFAULT_ENV };
  field.resolveTick(0);
  field.sampleInto((bbox.north + bbox.south) / 2, (bbox.east + bbox.west) / 2, value);
  return value;
}
function manualWeather(env: EnvironmentState, mode: 'manual' | 'captured' = 'manual'): WeatherInput {
  return { field: new ConstantEnvironmentField(env), identity: { id: mode === 'manual' ? 'manual-environment' : 'captured-environment', mode, validTimesMs: [] } };
}
function liveWeather(field: OpenMeteoEnvironmentField): WeatherInput {
  const forecast = field.forecast;
  const validTimesMs = [...new Set([forecast.currentTimeMs, ...forecast.validTimesMs])].sort((a, b) => a - b);
  return { field, identity: { id: 'open-meteo-forecast', mode: 'live', validTimesMs } };
}
function makeSpec(grid: GridConfig, base?: Generation, patch?: GenerationPatch): GenerationSpec {
  const engine = base?.engine;
  const env = { ...(patch?.env ?? base?.spec.env ?? engine?.env ?? DEFAULT_ENV) };
  /** An explicit `terrainWind: null` patch is a clear; only an absent key inherits the base selection. */
  const terrainWind = patch !== undefined && 'terrainWind' in patch ? patch.terrainWind ?? null : base?.spec.terrainWind ?? null;
  return { grid, env, weather: patch?.weather ?? base?.spec.weather ?? manualWeather(env), terrainWind, tuning: { spreadScale: patch?.tuning?.spreadScale ?? base?.spec.tuning.spreadScale ?? engine?.tuning.spreadScale ?? ADOPTED_CALIBRATION_MANIFEST?.candidate.spreadScale ?? DEFAULT_TUNING.spreadScale, maxSpreadProb: patch?.tuning?.maxSpreadProb ?? base?.spec.tuning.maxSpreadProb ?? engine?.tuning.maxSpreadProb ?? 1, minutesPerTick: patch?.tuning?.minutesPerTick ?? base?.spec.tuning.minutesPerTick ?? engine?.tuning.minutesPerTick ?? grid.cellSizeM / REFERENCE_CELL_M }, factorOverrides: patch?.factorOverrides ?? (engine ? factorOverrides(engine) : {}), spottingEnabled: patch?.spottingEnabled ?? base?.spec.spottingEnabled ?? engine?.spottingEnabled ?? false, profile: 'live', profileId: null, importedBundle: null };
}
function updatePending(generation: Generation): void {
  if (!storeCreated || preparing !== generation) return;
  const detail = generation.spec.profile === 'live' ? 'Preparing complete live replacement inputs…' : generation.spec.profile === 'offline-fallback' ? 'Validating explicit offline fallback profile…' : 'Validating network-isolated portable replay…';
  useSimStore.setState({ fuelData: generation.fuel, elevationData: generation.elevation, moistureData: generation.moisture, spottingData: generation.spotting, crownData: generation.crown, engineDetail: detail });
}
function buildGeneration(spec: GenerationSpec, retainedGenerationId: number | null = null): Generation {
  const publication: GenerationPublication = { state: 'private' };
  const replay = spec.profile !== 'live';
  const generation: Generation = {
    id: ++nextGenerationId,
    retainedGenerationId,
    publication,
    engine: null as unknown as SimulationEngine,
    spec,
    providers: null as unknown as ProviderSet,
    fuel: replay ? { mode: 'loading' as const, detail: 'Validating captured fuel artifact…' } : INITIAL_FUEL,
    elevation: replay ? { mode: 'loading' as const, detail: 'Validating captured elevation artifact…' } : INITIAL_ELEVATION,
    moisture: { ...INITIAL_MOISTURE, replay, snapshotId: spec.profileId },
    spotting: replay ? { ...INITIAL_SPOTTING, detail: 'Validating captured EVT artifact…' } : INITIAL_SPOTTING,
    crown: replay
      ? { mode: 'unavailable', detail: `Captured profile has no LF2022 CBH · ${CROWN_MIXED_VINTAGE_PROVENANCE}`, coveredBurnableCells: 0 }
      : INITIAL_CROWN,
    status: 'loading' as EngineStatus,
    manifest: null,
    artifactBytes: null,
    providerResults: null,
    profileInputs: null,
    profileCapturedAtMs: null,
    resolvedTerrainWind: spec.terrainWind,
    retainedWeather: null,
  };
  const id = generation.id;
  const onFuel = (status: FuelDataStatus) => { if (generation.id !== id) return; generation.fuel = status; updatePending(generation); };
  const onElevation = (status: ElevationDataStatus) => { if (generation.id !== id) return; generation.elevation = status; updatePending(generation); };
  const onMoisture = (status: MoistureDataStatus) => { if (generation.id !== id) return; generation.moisture = status; updatePending(generation); };
  const onSpotting = (status: EvtDataStatus) => { if (generation.id !== id) return; generation.spotting = status; updatePending(generation); };
  const onCrown = (status: CbhDataStatus) => { if (generation.id !== id) return; generation.crown = status; updatePending(generation); };
  let providers: ProviderSet;
  const terrainProvider = spec.terrainWind ? preparedWindFieldProvider({ ...spec.terrainWind, onSolved: (series) => { generation.resolvedTerrainWind = { ...spec.terrainWind!, series }; generation.engine.environmentField = new TerrainWindEnvironmentField({ bbox: spec.grid.bbox, series, relativeHumidityPct: spec.env.relHumidityPct, airTempC: spec.env.airTempC }); Object.assign(generation.engine.env, weatherSample(generation.engine.environmentField, spec.grid.bbox)); } }) : undefined;
  if (replay) {
    let load: Promise<CompleteProfile> | null = null;
    const loadProfile = () => load ??= (spec.importedBundle
      ? Promise.resolve(spec.importedBundle.profile)
      : profileStorage.load(spec.profileId!)).then((profile) => {
        generation.providerResults = profile.providerResults ?? null;
        generation.profileCapturedAtMs = profile.manifest.capturedAtMs;
        if (profile.windField) {
          generation.resolvedTerrainWind = { series: profile.windField, rawArtifacts: profile.providerResults?.windField?.rawArtifacts ?? [], sourceUrl: profile.providerResults?.windField?.source.url };
          generation.engine.environmentField = new TerrainWindEnvironmentField({ bbox: spec.grid.bbox, series: profile.windField, relativeHumidityPct: spec.env.relHumidityPct, airTempC: spec.env.airTempC });
          Object.assign(generation.engine.env, weatherSample(generation.engine.environmentField, spec.grid.bbox));
        }
        if (!spec.importedBundle) {
          const weather = decodeNormalizedWeather(profile.weather, spec.grid.bbox, spec.env, profile.manifest.inputs.weather.id);
          spec.weather = { field: weather.field, identity: { id: weather.providerId, mode: 'captured', validTimesMs: [...profile.manifest.inputs.weather.validTimesMs] } };
          if (!profile.windField) {
            generation.engine.environmentField = weather.field;
            Object.assign(generation.engine.env, weatherSample(weather.field, spec.grid.bbox));
          }
        }
        return profile;
      });
    providers = profileProviders(
      loadProfile,
      expectedProfileConfiguration(spec),
      (detail) => { generation.moisture = { ...generation.moisture, detail }; updatePending(generation); },
      (manifest) => { generation.profileInputs = manifest.inputs; },
    );
  } else {
    providers = {
      elevation: usgs3depElevation(onElevation),
      fuel: landfireFuel(onFuel),
      deadFuelMoisture: liveDeadFuelMoisture({ livePolicy: moistureLivePolicy, storage: moistureStorage, onStatus: onMoisture }),
      spottingEligibility: landfireEvt(onSpotting),
      crown: landfireCbh(onCrown),
      ...(terrainProvider ? { windField: terrainProvider } : {}),
    };
  }
  generation.providers = providers;
  generation.engine = new SimulationEngine({ grid: spec.grid, factors: [], providers, environmentField: spec.terrainWind ? new TerrainWindEnvironmentField({ bbox: spec.grid.bbox, series: spec.terrainWind.series, relativeHumidityPct: spec.env.relHumidityPct, airTempC: spec.env.airTempC }) : spec.weather.field, tuning: spec.tuning, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled, publicationLifecycle: publication });
  return generation;
}

function testPreparedProvider(role: 'elevation' | 'fuel' | 'moisture' | 'evt', provider: LayerProvider, grid: SimulationEngine['grid'], timestamp: number, validTimesMs: readonly number[] = []): PreparedProviderResult {
  if (import.meta.env.MODE !== 'test') throw new Error(`Provider ${role} completed without structured provenance.`);
  const providerIds = {
    elevation: 'usgs-3dep-bare-earth',
    fuel: 'landfire-lf2024-fbfm40',
    moisture: 'gridmet-nbm-nelson',
    evt: 'landfire-lf2024-evt',
  } as const;
  const bytes = new TextEncoder().encode(canonicalJson({ providerId: provider.id, source: provider.source })).buffer as ArrayBuffer;
  return copyPreparedProviderResult({
    providerId: providerIds[role],
    providerVersion: `${provider.id}-fixture-v1`,
    source: provider.source,
    requestedAtMs: timestamp,
    retrievedAtMs: timestamp,
    validTimesMs: [...validTimesMs],
    coverage: { coveredCells: grid.size, totalCells: grid.size, percent: 100 },
    resolution: { x: grid.cellSizeM, y: grid.cellSizeM, unit: 'simulation-cell' },
    nodata: { count: 0, value: null },
    configurationIdentity: canonicalJson({ providerId: provider.id, source: provider.source }),
    rawArtifacts: [{ role: 'fixture-input', contentType: 'application/json', sourceUrl: provider.source.url ?? null, bytes }],
  });
}

function weatherProviderResult(generation: Generation, timestamp: number): PreparedProviderResult {
  const retained = generation.providerResults?.weather ?? generation.retainedWeather;
  if (retained) return ownPreparedProviderResult(retained);
  const field = generation.spec.weather.field;
  if (field instanceof OpenMeteoEnvironmentField) {
    const forecast = field.forecast;
    const acquisition = field.takeAcquisition();
    if (!acquisition && import.meta.env.MODE !== 'test') throw new Error('Open-Meteo exact response bytes were already released or never captured.');
    const rawBytes = acquisition?.rawBytes ?? new TextEncoder().encode(canonicalJson({ forecast })).buffer as ArrayBuffer;
    const requestUrl = acquisition?.requestUrl ?? 'https://api.open-meteo.com/v1/forecast?fixture';
    const validTimesMs = [...new Set([forecast.currentTimeMs, ...forecast.validTimesMs])].sort((a, b) => a - b);
    const locations = forecast.lattice.rows * forecast.lattice.cols;
    return ownPreparedProviderResult({
      providerId: 'open-meteo-forecast',
      providerVersion: 'forecast-api-v1',
      source: { name: 'Open-Meteo forecast', mode: 'live', url: requestUrl },
      requestedAtMs: acquisition?.requestedAtMs ?? timestamp,
      retrievedAtMs: acquisition?.retrievedAtMs ?? timestamp,
      validTimesMs,
      coverage: { coveredCells: locations, totalCells: locations, percent: 100 },
      resolution: { x: generation.engine.grid.cellSizeM, y: generation.engine.grid.cellSizeM, unit: 'simulation-cell' },
      nodata: { count: 0, value: null },
      normalization: { decision: 'none', affectedCells: 0, replacementValue: null },
      captureFreshness: { validTimeMs: forecast.currentTimeMs, maxAgeMs: 2 * 60 * 60 * 1_000 },
      configurationIdentity: requestUrl,
      rawArtifacts: [{ role: 'forecast-json', contentType: acquisition?.contentType ?? 'application/json', sourceUrl: requestUrl, bytes: rawBytes }],
    });
  }
  const raw = new TextEncoder().encode(canonicalJson({ environment: generation.spec.env, validTimesMs: generation.spec.weather.identity.validTimesMs })).buffer as ArrayBuffer;
  return ownPreparedProviderResult({
    providerId: generation.spec.weather.identity.id,
    providerVersion: 'manual-environment-v1',
    source: { name: 'Operator-entered environment', mode: 'manual' },
    requestedAtMs: timestamp,
    retrievedAtMs: timestamp,
    validTimesMs: [],
    coverage: { coveredCells: 1, totalCells: 1, percent: 100 },
    resolution: { x: 1, y: 1, unit: 'simulation-cell' },
    nodata: { count: 0, value: null },
    normalization: { decision: 'none', affectedCells: 0, replacementValue: null },
    configurationIdentity: canonicalJson({ environment: generation.spec.env }),
    rawArtifacts: [{ role: 'environment-json', contentType: 'application/json', sourceUrl: null, bytes: raw }],
  });
}

async function manifestFor(generation: Generation): Promise<RunManifest> {
  if (generation.spec.profile === 'imported-replay') {
    if (!generation.spec.importedBundle) throw new Error('Verified imported bundle is unavailable.');
    generation.artifactBytes = generation.spec.importedBundle.artifactBytes;
    generation.providerResults = generation.spec.importedBundle.profile.providerResults ?? null;
    return generation.spec.importedBundle.manifest;
  }
  const timestamp = Date.now();
  const providersByRole = {
    elevation: generation.providers.elevation,
    fuel: generation.providers.fuel,
    moisture: generation.providers.deadFuelMoisture,
    evt: generation.providers.spottingEligibility,
  };
  if (!providersByRole.evt) throw new Error('EVT provider provenance is unavailable.');
  const collect = (role: 'elevation' | 'fuel' | 'moisture' | 'evt', provider: LayerProvider, validTimesMs: readonly number[] = []): PreparedProviderResult => {
    const transferred = provider.takePrepared?.();
    return ownPreparedProviderResult(transferred ?? provider.prepared?.() ?? testPreparedProvider(role, provider, generation.engine.grid, timestamp, validTimesMs));
  };
  /** Extensible role registry: future providers add one prepared result here; hashing/layout remain generic. */
  const prepared: Record<string, PreparedProviderResult> = {
    elevation: collect('elevation', providersByRole.elevation),
    fuel: collect('fuel', providersByRole.fuel),
    moisture: collect('moisture', providersByRole.moisture, [generation.moisture.requestedTimeMs, generation.moisture.gridMetValidDayMs].filter((time): time is number => time != null).sort((a, b) => a - b)),
    evt: collect('evt', providersByRole.evt),
    weather: weatherProviderResult(generation, timestamp),
  };
  const windCapture = generation.providers.windField ? generation.providers.windField.takePrepared?.() ?? generation.providers.windField.prepared?.() : null;
  if (generation.resolvedTerrainWind && !windCapture) throw new Error('Solved terrain wind provider provenance is unavailable; retaining prior publication.');
  if (windCapture) {
    /** Canonical layout requires the solved-series artifact first (raw/windField/01-solved-series.bin); replayed captures already carry it. */
    const hasSolved = windCapture.rawArtifacts.some((artifact) => artifact.role === 'solved-series');
    const rawArtifacts = generation.resolvedTerrainWind && !hasSolved ? [{ role: 'solved-series', contentType: 'application/vnd.emberline.wind-series+json', sourceUrl: null, bytes: await encodeWindSeries(generation.resolvedTerrainWind.series) }, ...windCapture.rawArtifacts] : windCapture.rawArtifacts;
    prepared.windField = ownPreparedProviderResult({ ...windCapture, rawArtifacts });
  }
  /** Crown CBH is diagnostic-only: a successful capture registers under the dynamic `crown` role (raw audit bytes, no normalized artifact); accepted-unavailable crown state is omitted, never fabricated. */
  const crownCapture = generation.providers.crown ? generation.providers.crown.takePrepared?.() ?? generation.providers.crown.prepared?.() ?? null : null;
  if (crownCapture) prepared.crown = ownPreparedProviderResult(crownCapture);
  generation.providerResults = Object.freeze(Object.fromEntries(Object.entries(prepared))) as CompleteProfile['providerResults'];
  const rawPathsByRole: Record<string, string[]> = Object.fromEntries(Object.keys(prepared).map((role) => [role, []]));
  const artifacts: RunArtifactIdentity[] = [];
  const artifactBytes: Record<string, ArrayBuffer> = {};
  for (const [role, result] of Object.entries(prepared)) {
    for (let index = 0; index < result.rawArtifacts.length; index++) {
      const raw = result.rawArtifacts[index];
      const safeRole = raw.role.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'source';
      const path = `raw/${role}/${String(index + 1).padStart(2, '0')}-${safeRole}.bin`;
      const bytes = raw.bytes;
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      rawPathsByRole[role].push(path);
      artifactBytes[path] = bytes;
      artifacts.push({
        role: 'raw',
        name: raw.role,
        path,
        sha256: hash,
        byteLength: bytes.byteLength,
        contentType: raw.contentType,
        sourceUrl: raw.sourceUrl,
        sourceRelationship: { providerId: result.providerId, sourceRole: role, derivedFromPaths: [] },
      });
    }
  }
  const normalizedRole: Record<ArtifactName, 'elevation' | 'fuel' | 'moisture' | 'evt'> = {
    elevation: 'elevation', fuel: 'fuel', moisture1h: 'moisture', moisture10h: 'moisture', moisture100h: 'moisture', evt: 'evt',
  };
  const contentType: Record<ArtifactName, string> = {
    elevation: 'application/vnd.emberline.float32-array',
    fuel: 'application/vnd.emberline.uint8-array',
    moisture1h: 'application/vnd.emberline.float32-array',
    moisture10h: 'application/vnd.emberline.float32-array',
    moisture100h: 'application/vnd.emberline.float32-array',
    evt: 'application/vnd.emberline.int16-array',
  };
  const weatherBytes = encodeNormalizedWeather(generation.spec.weather.field, prepared.weather.providerId as 'manual-environment' | 'captured-environment' | 'open-meteo-forecast', generation.spec.env);
  const payloads = profilePayloads(generation.engine, weatherBytes);
  for (const name of ARTIFACT_NAMES) {
    const role = normalizedRole[name];
    const bytes = payloads[name];
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const path = `normalized/${name}.bin`;
    artifactBytes[path] = bytes;
    artifacts.push({
      role: 'normalized',
      name,
      path,
      sha256: hash,
      byteLength: bytes.byteLength,
      contentType: contentType[name],
      sourceUrl: null,
      sourceRelationship: { providerId: prepared[role].providerId, sourceRole: role, derivedFromPaths: rawPathsByRole[role] },
    });
  }
  const weatherHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', weatherBytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  artifactBytes['normalized/weather.json'] = weatherBytes;
  artifacts.push({
    role: 'normalized',
    name: 'weather',
    path: 'normalized/weather.json',
    sha256: weatherHash,
    byteLength: weatherBytes.byteLength,
    contentType: 'application/vnd.emberline.weather+json',
    sourceUrl: null,
    sourceRelationship: { providerId: prepared.weather.providerId, sourceRole: 'weather', derivedFromPaths: rawPathsByRole.weather },
  });
  const manifestProviders = Object.fromEntries(Object.entries(prepared).map(([role, result]) => {
    const mode = generation.spec.profile === 'offline-fallback' ? 'captured' : result.source.mode;
    const urls = [...new Set(result.rawArtifacts.map((artifact) => artifact.sourceUrl).filter((url): url is string => url !== null))];
    const value: RunProviderProvenance = {
      role,
      providerId: result.providerId,
      providerVersion: result.providerVersion,
      source: { name: result.source.name, mode, urls },
      requestedAtMs: result.requestedAtMs,
      retrievedAtMs: result.retrievedAtMs,
      validTimesMs: [...new Set(result.validTimesMs)].sort((a, b) => a - b),
      coverage: { ...result.coverage },
      resolution: { ...result.resolution },
      nodata: { ...result.nodata },
      normalization: result.normalization ? { ...result.normalization } : { decision: 'none', affectedCells: 0, replacementValue: null },
      configurationIdentity: result.configurationIdentity,
    };
    return [role, value];
  }));
  const weatherForecast = generation.spec.weather.field instanceof OpenMeteoEnvironmentField ? generation.spec.weather.field.forecast : null;
  const weatherTimes = weatherForecast ? [...weatherForecast.validTimesMs] : [];
  const providerValidTimes = Object.fromEntries(Object.entries(manifestProviders).map(([role, provider]) => [role, provider.validTimesMs])) as Record<string, readonly number[]>;
  const inputMode = (result: PreparedProviderResult): 'live' | 'captured' | 'manual' => generation.spec.profile === 'offline-fallback' ? 'captured' : result.source.mode === 'manual' ? 'manual' : 'live';
  const inputs: RunManifest['inputs'] = {
    elevation: { id: prepared.elevation.providerId, mode: inputMode(prepared.elevation), validTimesMs: [...providerValidTimes.elevation] },
    fuel: { id: prepared.fuel.providerId, mode: inputMode(prepared.fuel), validTimesMs: [...providerValidTimes.fuel] },
    moisture: { id: prepared.moisture.providerId, mode: inputMode(prepared.moisture), validTimesMs: [...providerValidTimes.moisture] },
    evt: { id: prepared.evt.providerId, mode: inputMode(prepared.evt), validTimesMs: [...providerValidTimes.evt] },
    weather: { id: prepared.weather.providerId, mode: inputMode(prepared.weather), validTimesMs: [...providerValidTimes.weather] },
    ...(prepared.windField && generation.resolvedTerrainWind ? { windField: { id: prepared.windField.providerId, mode: 'captured' as const, validTimesMs: [...generation.resolvedTerrainWind.series.validTimesMs] } } : {}),
  };
  const normalizedArtifacts = {} as Record<NormalizedArtifactName, { sha256: string; byteLength: number }>;
  for (const artifact of artifacts) if (artifact.role === 'normalized') normalizedArtifacts[artifact.name as NormalizedArtifactName] = { sha256: artifact.sha256, byteLength: artifact.byteLength };
  const freshnessSources: RunManifest['freshnessPolicy']['sources'] = Object.fromEntries(Object.entries(manifestProviders).map(([role, provider]) => {
    const asserted = prepared[role].captureFreshness;
    if (asserted) return [role, { providerId: provider.providerId, basis: 'valid-time' as const, validTimeMs: asserted.validTimeMs, maxAgeMs: asserted.maxAgeMs }];
    if (role === 'windField' && provider.validTimesMs.length > 0) return [role, { providerId: provider.providerId, basis: 'valid-time' as const, validTimeMs: provider.validTimesMs[0], maxAgeMs: Math.max(1, timestamp - provider.validTimesMs[0]) }];
    if (role === 'moisture' && provider.validTimesMs.length > 0) {
      const validTimeMs = generation.moisture.gridMetValidDayMs ?? provider.validTimesMs[0];
      const maxAgeMs = generation.moisture.gridMetFreshnessLimitMs ?? 72 * 60 * 60 * 1_000;
      return [role, { providerId: provider.providerId, basis: 'valid-time' as const, validTimeMs, maxAgeMs }];
    }
    return [role, { providerId: provider.providerId, basis: 'none' as const, validTimeMs: null, maxAgeMs: null }];
  }));
  const solvedWindArtifact = artifacts.find((artifact) => artifact.role === 'raw' && artifact.sourceRelationship.sourceRole === 'windField' && artifact.name === 'solved-series');
  const windSeries = generation.resolvedTerrainWind?.series;
  const metadataValue = windSeries?.provenance.sourceMetadata;
  const cellIdsValue = windSeries?.provenance.sourceCellIdentities;
  const mappingValue = windSeries?.provenance.mapping;
  /** Runtime-narrowed plain record; the Record view is what the manifest schema serializes. */
  const provenanceMetadata = metadataValue && typeof metadataValue === 'object' && !Array.isArray(metadataValue) ? metadataValue as Readonly<Record<string, unknown>> : undefined;
  const provenanceCellIds: readonly string[] | undefined = Array.isArray(cellIdsValue) && cellIdsValue.length > 0 && cellIdsValue.every((id) => typeof id === 'string' && id.length > 0) ? cellIdsValue : undefined;
  const provenanceMapping = mappingValue && typeof mappingValue === 'object' && !Array.isArray(mappingValue) ? mappingValue : undefined;
  if (windSeries && solvedWindArtifact && (!provenanceMetadata || !provenanceCellIds || !provenanceMapping)) throw new Error('Solved terrain wind series lacks bound source metadata/cell identities; refusing unverifiable manifest.');
  const windField = windSeries && solvedWindArtifact ? {
    methodVersion: windSeries.provenance.methodVersion as string,
    selectedWindMode: 'terrain-solved-10m' as const,
    horizonStartMs: windSeries.validTimesMs[0],
    horizonEndMs: windSeries.validTimesMs.at(-1)!,
    frameCount: 25 as const,
    frameHashes: await Promise.all(windSeries.frames.map((frame) => windFrameHash(frame))),
    solvedSeriesHash: solvedWindArtifact.sha256,
    rawHashes: prepared.windField?.rawArtifacts ? await Promise.all(prepared.windField.rawArtifacts.map(async (artifact) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', artifact.bytes)), (byte) => byte.toString(16).padStart(2, '0')).join(''))) : [],
    normalizedHashes: await Promise.all(windSeries.frames.map(async (frame) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(frame.eastMps))), (byte) => byte.toString(16).padStart(2, '0')).join(''))),
    /** Actual validated source metadata, cell identities, and mapping data bound by the provider at solve time — never prose placeholders. */
    sourceMetadata: provenanceMetadata!,
    sourceCellIdentities: [...provenanceCellIds!],
    mapping: canonicalJson(provenanceMapping),
    equations: [windSeries.diagnostics[0]?.equation ?? 'weighted continuity projection'],
    constants: { kappa: 0.4, charnockAlpha: 0.018 },
    mesh: windSeries.diagnostics[0]?.mesh,
    boundaries: windSeries.diagnostics[0]?.boundary,
    weights: windSeries.diagnostics[0]?.weights,
    convergence: { maxIterations: Math.max(...windSeries.diagnostics.map((diagnostic) => diagnostic.iterations)), maxResidual: Math.max(...windSeries.diagnostics.map((diagnostic) => diagnostic.residualLInf)), allConverged: true as const },
    disclosure: 'NBM ~2.5 km boundary gradients; solved 10 m diagnostic output, not a 30 m observation or forecast; mass-consistent, not CFD/eddy accurate',
  } : undefined;
  const draft: RunManifestDraft = {
    schemaVersion: 1,
    generationId: generation.id,
    createdMs: timestamp,
    capturedAtMs: generation.profileCapturedAtMs ?? timestamp,
    inputProfile: generation.spec.profile,
    selectedProfileId: generation.spec.profileId,
    sourcePolicy: generation.spec.profile === 'offline-fallback' ? 'explicit-exact-captured-profile' : `live-only:${moistureLivePolicy}`,
    fallbackDecision: generation.spec.profile === 'offline-fallback' ? 'operator-captured-profile' : 'none',
    engine: ENGINE_IDENTITY,
    configuration: configuration(generation.spec, generation.engine),
    providers: manifestProviders,
    inputs,
    weatherTimeline: { currentTimeMs: weatherForecast?.currentTimeMs ?? null, validTimesMs: weatherTimes },
    freshnessPolicy: { currentAgeExemptOnReplay: true, sources: freshnessSources },
    artifacts: normalizedArtifacts,
    ...(windField ? { windField } : {}),
    bundleArtifacts: artifacts,
  };
  const manifest = await finalizeRunManifest(draft);
  generation.artifactBytes = Object.freeze(artifactBytes);
  return manifest;
}
function publishState(generation: Generation): Partial<SimStore> {
  const engine = generation.engine;
  const env = { ...engine.env };
  const environmentMode = generation.spec.weather.identity.mode === 'live' ? 'live' : 'manual';
  const replay = generation.spec.profile !== 'live';
  return {
    running: false,
    windFieldStatus: generation.resolvedTerrainWind ? 'terrain-solved' : 'unavailable',
    windFieldDetail: generation.resolvedTerrainWind ? `WFIELD-1.1 3-D terrain-solved 10 m · ${generation.resolvedTerrainWind.series.frames.length} frames · exact replay` : 'No validated NBM capture selected; ordinary weather is not labelled as raw NBM.',
    env,
    risk: computeRisk(env),
    factors: factorViews(engine, environmentMode, useSimStore.getState().factorOrigins),
    stats: engine.stats(),
    gridInfo: gridInfoOf(engine),
    environmentMode,
    weatherStatus: environmentMode === 'live' ? 'live' : 'idle',
    weatherError: null,
    weatherSampleLabel: 'GRID CENTER',
    spreadScale: engine.tuning.spreadScale,
    fuelData: generation.fuel,
    elevationData: generation.elevation,
    moistureData: generation.moisture,
    spottingData: generation.spotting,
    engineStatus: 'ready',
    engineDetail: replay ? 'REPLAY — NOT CURRENT CONDITIONS · captured source times preserved; current-age freshness exempt' : 'Complete live manifest published; simulation ready',
    inputProfile: generation.spec.profile,
    runManifest: generation.manifest,
    elevationScale: buildElevationColorScale(engine.grid.elevation),
    minutesPerTick: engine.tuning.minutesPerTick,
    hoveredFireOutputCell: null,
    spottingEnabled: engine.spottingEnabled,
    spottingAlbiniApproximationDisclosure: engine.spottingAlbiniApproximationDisclosure,
    emberEvents: engine.emberEvents.snapshot(),
    ...(generation.spec.profile === 'imported-replay' ? { archiveStatus: 'imported' as const, archiveDetail: `Imported verified historical replay ${generation.manifest?.id ?? ''}.` } : {}),
  };
}
function releaseGenerationCaptures(generation: Generation): void {
  generation.providers.elevation.releasePrepared?.();
  generation.providers.fuel.releasePrepared?.();
  generation.providers.deadFuelMoisture.releasePrepared?.();
  generation.providers.crown?.releasePrepared?.();
  generation.providers.spottingEligibility?.releasePrepared?.();
  generation.providers.windField?.releasePrepared?.();
  generation.artifactBytes = null;
  generation.providerResults = null;
  generation.profileInputs = null;
  generation.retainedWeather = null;
}

function watch(generation: Generation): void {
  const completion = Promise.all([generation.engine.ready, generation.engine.spottingReady, generation.engine.crownReady.catch(() => undefined)]).then(
    async () => {
      if (preparing !== generation) return;
      if (generation.spec.profile !== 'live') {
        generation.fuel = { mode: 'replay', detail: 'Captured verified fuel artifact' };
        generation.elevation = { mode: 'ready', detail: 'Captured verified elevation artifact' };
        generation.moisture = { ...generation.moisture, mode: 'ready', replay: true, detail: 'Captured verified dead-fuel moisture artifacts' };
        generation.spotting = { ...generation.spotting, mode: 'ready', detail: 'Captured verified EVT eligibility artifact' };
        generation.crown = { mode: 'unavailable', detail: `Captured profile has no LF2022 CBH · ${CROWN_MIXED_VINTAGE_PROVENANCE}`, coveredBurnableCells: 0 };
      }
      const manifest = await manifestFor(generation);
      if (preparing !== generation) return;
      generation.manifest = manifest;
      generation.status = 'ready';
      generation.publication.state = 'published';
      const prior = published;
      published = generation;
      preparing = null;
      failed = null;
      if (prior) {
        prior.engine.dispose();
        releaseGenerationCaptures(prior);
      }
      tickOff?.();
      tickOff = generation.engine.onTick(onTick);
      useSimStore.setState(publishState(generation)); simEvents.emit('grid'); simEvents.emit('invalidate');
      invalidateEnsembleOnGenerationSwap(generation.id);
      invalidateDetectionsOnGenerationSwap(generation.id);
    },
  ).catch((error: unknown) => {
    if (preparing !== generation) return;
    generation.status = 'error';
    preparing = null;
    failed = generation;
    generation.engine.dispose();
    releaseGenerationCaptures(generation);
    stopTimer();
    const prior = published;
    /** Wind-seam replacements (a new selection, or a clear of a terrain-wind prior) restore the prior runnable generation; ordinary replacement failures keep the T8 superseded-until-recovery contract. */
    if (prior && prior.publication.state === 'superseded' && (generation.spec.terrainWind || prior.resolvedTerrainWind)) {
      prior.publication.state = 'published';
      prior.status = 'ready';
      useSimStore.setState({ ...publishState(prior), running: false, engineStatus: 'error', engineDetail: `Replacement failed; prior runnable generation retained for recovery. ${error instanceof Error ? error.message : String(error)}`, windFieldStatus: 'error', windFieldDetail: generation.spec.terrainWind ? `Replacement rejected; prior terrain/weather generation retained. ${error instanceof Error ? error.message : String(error)}` : `Replacement without terrain wind failed; prior generation retained. ${error instanceof Error ? error.message : String(error)}` });
    } else {
      useSimStore.setState({ running: false, engineStatus: 'error', engineDetail: error instanceof Error ? error.message : String(error), inputProfile: generation.spec.profile, elevationScale: published ? buildElevationColorScale(published.engine.grid.elevation) : null });
    }
    simEvents.emit('invalidate');
  });
  generationCompletion = completion.then(() => undefined, () => undefined);
}
function onTick(stats: TickStats): void {
  if (!interactive() || !published) return;
  const engine = published.engine;
  const env = { ...engine.env };
  useSimStore.setState({
    stats,
    env,
    risk: computeRisk(env),
    weatherSampleLabel: engine.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER',
    emberEvents: engine.emberEvents.snapshot(),
    crownEvents: engine.crownEvents.snapshot(),
  });
  simEvents.emit('paint');
  if (useSimStore.getState().running && stats.burningCount === 0 && stats.tick > 0) useSimStore.getState().pause();
}

const initial = buildGeneration(makeSpec(DEFAULT_CONFIG));
preparing = initial;

export function getEngine(): SimulationEngine { return activeEngine(); }
export function waitForGeneration(): Promise<void> { return generationCompletion; }

export const useSimStore = create<SimStore>()((set, get) => {
  const begin = (spec: GenerationSpec) => {
    stopTimer();
    /** A rebuild that reuses the identical weather field aliases a prior generation's retained exact-response provenance; `takeAcquisition` is transfer-once, so the bytes live on the retained result after first publication. */
    const inheritedWeather = [preparing, failed, published]
      .filter((candidate): candidate is Generation => candidate != null && candidate.spec.weather.field === spec.weather.field)
      .map((candidate) => candidate.providerResults?.weather ?? candidate.retainedWeather)
      .find((result): result is PreparedProviderResult => result != null) ?? null;
    if (preparing) {
      preparing.engine.dispose();
      releaseGenerationCaptures(preparing);
    }
    if (failed) releaseGenerationCaptures(failed);
    failed = null;
    const retained = published;
    if (retained?.engine.publicationStatus === 'published') {
      retained.status = 'superseded';
      retained.publication.state = 'superseded';
    }
    const generation = buildGeneration(spec, retained?.id ?? null);
    generation.retainedWeather = inheritedWeather;
    preparing = generation;
    set({ running: false, engineStatus: retained ? 'superseded' : 'loading', engineDetail: statusDetail(retained ? 'superseded' : 'loading'), inputProfile: spec.profile, fuelData: generation.fuel, elevationData: generation.elevation, moistureData: generation.moisture, spottingData: generation.spotting, crownData: generation.crown, elevationScale: retained ? buildElevationColorScale(retained.engine.grid.elevation) : null });
    watch(generation);
  };
  const rebuild = (grid: GridConfig, patch?: GenerationPatch) => begin(makeSpec(grid, published ?? failed ?? preparing ?? undefined, patch));
  const restorePublished = (replacement: Generation) => {
    if (!published || replacement.retainedGenerationId !== published.id || published.engine.publicationStatus !== 'superseded') return;
    published.publication.state = 'published';
    published.status = 'ready';
    failed = null;
    releaseGenerationCaptures(replacement);
    set(publishState(published));
    simEvents.emit('invalidate');
  };
  const advance = (target: SimulationEngine): void => {
    try { target.step(); } catch (error) {
      stopTimer();
      set({ running: false, windFieldStatus: 'error', windFieldDetail: error instanceof Error ? error.message : String(error) });
    }
  };
  const { spreadScaleOrigin: initialSpreadScaleOrigin, factorOrigins: initialFactorOrigins } = initialParameterOrigins();
  return {
    running: false, speedTps: 10, stats: initial.engine.stats(), env: { ...initial.engine.env }, risk: computeRisk(initial.engine.env), environmentMode: 'manual', weatherStatus: 'idle', weatherError: null, weatherSampleLabel: 'GRID CENTER', factors: factorViews(initial.engine, 'manual', initialFactorOrigins), gridInfo: gridInfoOf(initial.engine), spreadScale: initial.engine.tuning.spreadScale, spreadScaleOrigin: initialSpreadScaleOrigin, factorOrigins: initialFactorOrigins, fuelData: initial.fuel, elevationData: initial.elevation, engineStatus: 'loading', engineDetail: statusDetail('loading'), inputProfile: 'live', runManifest: null, elevationScale: null, minutesPerTick: initial.engine.tuning.minutesPerTick, displayMode: 'fuel', moistureClass: '1h', fireOutputQuantity: 'arrival', hoveredFireOutputCell: null, moistureData: initial.moisture, moistureLivePolicy, moistureSnapshots: [], completeProfiles: [], captureStatus: 'idle', captureDetail: '', viewBbox: initial.engine.grid.bbox, spottingEnabled: initial.engine.spottingEnabled, spottingData: initial.spotting, spottingTransportDisclosure: initial.engine.spottingDisclosure, spottingAlbiniApproximationDisclosure: initial.engine.spottingAlbiniApproximationDisclosure, emberEvents: initial.engine.emberEvents.entries(),
    windFieldStatus: 'unavailable',
    windFieldDetail: 'No validated NBM capture selected; terrain-solved mode requires a complete trusted decoded capture.',
    archiveStatus: 'idle',
    mode: 'live',
    ensembleIgnitionCells: [],
    ensembleHorizonMinutes: DEFAULT_HORIZON_MINUTES,
    ensembleMemberCount: DEFAULT_MEMBER_COUNT,
    ensembleHorizonPresets: horizonPresetAvailability(null),
    ensembleStatus: 'idle',
    ensembleProgress: null,
    ensembleError: null,
    ensembleAggregate: null,
    ensembleManifest: null,
    ensembleLayer: 'probability',
    ensembleArrivalQuantile: 'p50',
    detectionFilters: { cutoffMs: Date.now(), includeLowConfidence: false },
    detectionCandidates: [],
    detectionRejectedRows: [],
    detectionMalformedCount: 0,
    detectionExcludedCutoffCount: 0,
    detectionExcludedLowConfidenceCount: 0,
    detectionExcludedOobCount: 0,
    detectionRowCount: 0,
    detectionCsvByteLength: 0,
    detectionStatus: 'idle',
    detectionError: null,
    detectionSnapshot: null,
    detectionConfirmSummary: null,
    detectionUnburnableMarkers: [],
    toggleRun() { if (!interactive()) return; get().running ? get().pause() : get().play(); },
    stepOnce() { if (interactive() && published) advance(published.engine); },
    archiveDetail: '',
    play() { if (!interactive() || get().running || !published) return; const target = published.engine; set({ running: true }); stopTimer(); timer = window.setInterval(() => { if (!interactive() || !published || published.engine !== target) { stopTimer(); if (get().running) set({ running: false }); return; } advance(target); }, Math.max(25, 1000 / get().speedTps)); },
    pause() { stopTimer(); if (get().running) set({ running: false }); },
    resetFires() { if (!interactive() || !published) return; get().pause(); published.engine.resetFires(); simEvents.emit('invalidate'); },
    setSpeed(tps) { set({ speedTps: tps }); if (get().running) get().play(); },
    setTerrainWindField(selection) {
      weatherToken++;
      if (!interactive() || !published) return;
      const base = published;
      if (!selection) {
        set({ windFieldStatus: 'unavailable', windFieldDetail: 'Terrain wind selection cleared; ordinary weather remains separate from raw NBM.' });
        rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }, { terrainWind: null, env: base.spec.env, weather: manualWeather(base.spec.env) });
        return;
      }
      try {
        if (selection.series.frames.length !== 25) throw new Error('Terrain wind selection requires all 25 frames.');
        if (!selection.capture || !selection.mesh) throw new Error('Terrain wind selection requires raw NBM/MODIS/LF2022 capture inputs and a terrain mesh for fail-closed validation.');
        const env = { ...base.spec.env };
        set({ windFieldStatus: 'terrain-solved', windFieldDetail: 'Preparing immutable WFIELD-1.1 terrain wind replacement…' });
        rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }, { terrainWind: selection, env, weather: manualWeather(env) });
      } catch (error) {
        set({ windFieldStatus: 'error', windFieldDetail: error instanceof Error ? error.message : String(error) });
      }
    },
    setEnvField(patch) {
      weatherToken++;
      if (!interactive() || !published) return;
      const base = published;
      const env = { ...base.spec.env, ...patch };
      rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }, { env, weather: manualWeather(env) });
    },
    async fetchLiveWeather() {
      if (!interactive() || !published) return;
      const requestToken = ++weatherToken;
      const target = published;
      set({ weatherStatus: 'loading', weatherError: null });
      try {
        const field = await fetchOpenMeteoField(target.engine.grid.bbox);
        if (requestToken !== weatherToken || !interactive() || published?.engine !== target.engine) return;
        const weather = liveWeather(field);
        const env = weatherSample(field, target.engine.grid.bbox);
        rebuild({ ...target.spec.grid, bbox: { ...target.spec.grid.bbox } }, { env, weather });
      } catch (error) {
        if (requestToken !== weatherToken || published?.engine !== target.engine) return;
        set({ weatherStatus: 'error', weatherError: error instanceof Error ? error.message : 'Open-Meteo request failed' });
      }
    },
    setFactorEnabled(id, enabled) { if (!interactive() || !published) return; const overrides = factorOverrides(published.engine); if (!overrides[id]) return; overrides[id] = { ...overrides[id], enabled }; rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { factorOverrides: overrides }); },
    setFactorWeight(id, weight) { if (!interactive() || !published) return; const overrides = factorOverrides(published.engine); if (!overrides[id]) return; overrides[id] = { ...overrides[id], weight }; set((state) => ({ factorOrigins: { ...state.factorOrigins, [id]: MANUAL_ORIGIN } })); rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { factorOverrides: overrides }); },
    setSpreadScale(scale) { if (!interactive() || !published) return; set({ spreadScaleOrigin: MANUAL_ORIGIN }); rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { tuning: { spreadScale: scale, maxSpreadProb: published.engine.tuning.maxSpreadProb } }); },
    setDisplayMode(mode) { if ((mode === 'elevation' || mode === 'moisture' || mode === 'outputs') && !published && get().displayMode !== mode) return; if (mode === get().displayMode) return; if (mode !== 'outputs') set({ hoveredFireOutputCell: null }); set({ displayMode: mode }); simEvents.emit('invalidate'); },
    setMoistureClass(moistureClass) { if (moistureClass !== get().moistureClass) { set({ moistureClass }); simEvents.emit('invalidate'); } },
    setFireOutputQuantity(quantity) { if (quantity !== get().fireOutputQuantity) { set({ fireOutputQuantity: quantity }); simEvents.emit('invalidate'); } },
    setHoveredFireOutputsAtLngLat(lng, lat) {
      if (!published) { set({ hoveredFireOutputCell: null }); return; }
      const { grid } = published.engine;
      const cellRC = grid.lngLatToCell(lng, lat);
      if (!cellRC) { set({ hoveredFireOutputCell: null }); return; }
      const values = fireOutputValuesAt(published.engine, grid.idx(cellRC.row, cellRC.col));
      set({ hoveredFireOutputCell: { row: cellRC.row, col: cellRC.col, values } });
    },
    clearHoveredFireOutputs() { set({ hoveredFireOutputCell: null }); },
    exportFireOutputsGeoJSON() { return published ? canonicalFireOutputsGeoJSON(published.engine) : null; },
    setMoistureLivePolicy(policy) { if (policy === moistureLivePolicy) return; moistureLivePolicy = policy; set({ moistureLivePolicy: policy }); const base = published ?? failed ?? preparing; if (base) rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }); },
    setSpottingEnabled(enabled) { if (!interactive() || !published) return; rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { spottingEnabled: enabled }); },
    async refreshMoistureSnapshots() { try { set({ moistureSnapshots: await moistureStorage.list() }); } catch { set({ moistureSnapshots: [] }); } },
    replayMoistureSnapshot() { /* A moisture-only replay is not a complete profile and cannot create a runnable generation. */ },
    async deleteMoistureSnapshot(id) { await moistureStorage.delete(id); await get().refreshMoistureSnapshots(); },
    async refreshCompleteProfiles() { try { set({ completeProfiles: await profileStorage.list() }); } catch { set({ completeProfiles: [] }); } },
    async saveCompleteOfflineProfile() {
      if (!interactive() || !published || published.spec.profile !== 'live') { set({ captureStatus: 'error', captureDetail: 'Only a ready live generation can be captured.' }); return; }
      const generation = published;
      if (generation.fuel.mode !== 'live' || generation.elevation.mode !== 'ready' || generation.moisture.mode !== 'ready' || generation.moisture.replay || generation.spotting.mode !== 'ready') { set({ captureStatus: 'error', captureDetail: 'Complete capture requires every mandatory live artifact to be ready.' }); return; }
      set({ captureStatus: 'saving', captureDetail: 'Hashing and storing every complete input artifact…' });
      try {
        const weatherBytes = encodeNormalizedWeather(generation.spec.weather.field, generation.manifest!.providers.weather.providerId as 'manual-environment' | 'captured-environment' | 'open-meteo-forecast', generation.spec.env);
        const payloads = profilePayloads(generation.engine, weatherBytes);
        const artifacts = {} as Record<string, { sha256: string; byteLength: number }>;
        for (const [name, bytes] of Object.entries(payloads) as [keyof CompleteProfilePayloads, ArrayBuffer][]) artifacts[name] = { sha256: await crypto.subtle.digest('SHA-256', bytes).then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')), byteLength: bytes.byteLength };
        const capturedAtMs = Date.now();
        const inputs = generation.manifest?.inputs;
        if (!inputs || !generation.providerResults) throw new Error('Published generation has no complete portable manifest.');
        if (inputs.elevation.id !== 'usgs-3dep-bare-earth' || inputs.fuel.id !== 'landfire-lf2024-fbfm40' || inputs.moisture.id !== 'gridmet-nbm-nelson' || inputs.evt.id !== 'landfire-lf2024-evt') throw new Error('Published generation input identities are incompatible with complete-profile capture.');
        const weatherId = inputs.weather.id;
        if (weatherId !== 'manual-environment' && weatherId !== 'open-meteo-forecast' && weatherId !== 'captured-environment') throw new Error('Published generation weather identity is incompatible with complete-profile capture.');
        const profileInputs: CompleteProfileManifest['inputs'] = {
          elevation: { id: 'usgs-3dep-bare-earth', mode: inputs.elevation.mode, validTimesMs: [...inputs.elevation.validTimesMs] },
          fuel: { id: 'landfire-lf2024-fbfm40', mode: inputs.fuel.mode, validTimesMs: [...inputs.fuel.validTimesMs] },
          moisture: { id: 'gridmet-nbm-nelson', mode: inputs.moisture.mode, validTimesMs: [...inputs.moisture.validTimesMs] },
          evt: { id: 'landfire-lf2024-evt', mode: inputs.evt.mode, validTimesMs: [...inputs.evt.validTimesMs] },
          weather: { id: weatherId, mode: inputs.weather.mode, validTimesMs: [...inputs.weather.validTimesMs] },
          ...(generation.resolvedTerrainWind ? { windField: { id: WIND_FIELD_PROVIDER_ID, mode: 'captured' as const, validTimesMs: [...generation.resolvedTerrainWind.series.validTimesMs] } } : {}),
        };
        const solvedWind = generation.resolvedTerrainWind ? generation.providerResults?.windField?.rawArtifacts.find((artifact) => artifact.role === 'solved-series') : undefined;
        if (generation.resolvedTerrainWind && !solvedWind) throw new Error('Solved terrain wind artifact is unavailable for complete profile persistence.');
        if (solvedWind) artifacts.windField = { sha256: await crypto.subtle.digest('SHA-256', solvedWind.bytes).then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')), byteLength: solvedWind.bytes.byteLength };
        const profile: CompleteProfile = { manifest: { schemaVersion: 1, id: `cp1-${capturedAtMs}-${artifacts.elevation.sha256.slice(0, 16)}`, capturedAtMs, sourceProfile: 'live-capture', inputs: profileInputs, configuration: configuration(generation.spec, generation.engine), artifacts: artifacts as CompleteProfile['manifest']['artifacts'] }, ...payloads, ...(generation.resolvedTerrainWind && solvedWind ? { windField: generation.resolvedTerrainWind.series, windFieldArtifact: solvedWind.bytes } : {}), providerResults: generation.providerResults };
        await profileStorage.save(profile);
        if (published !== generation || !interactive()) return;
        set({ completeProfiles: await profileStorage.list(), captureStatus: 'saved', captureDetail: `Saved complete live profile ${profile.manifest.id}; captured ${new Date(capturedAtMs).toISOString()}.` });
      } catch (error) {
        if (published === generation) set({ captureStatus: 'error', captureDetail: error instanceof Error ? error.message : String(error) });
      }
    },
    retryLive() { const base = failed ?? published; if (!base) return; rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }, { env: base.spec.env, weather: manualWeather(base.spec.env) }); },
    retryOfflineFallback(profileId) { const base = failed ?? published; if (!base) return; const spec = makeSpec({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }, base); begin({ ...spec, weather: manualWeather(spec.env, 'captured'), profile: 'offline-fallback', profileId }); },
    cancelReplacement() {
      const replacement = preparing ?? failed;
      if (!replacement || !published || replacement.retainedGenerationId !== published.id || published.engine.publicationStatus !== 'superseded') return;
      if (preparing === replacement) {
        replacement.engine.dispose();
        preparing = null;
      }
      failed = null;
      restorePublished(replacement);
    },
    async exportRunBundle() {
      const manifest = published?.manifest;
      const bytes = published?.artifactBytes;
      if (!interactive() || !published || !manifest || !bytes) {
        set({ archiveStatus: 'error', archiveDetail: 'A ready published run with complete portable artifacts is required for export.' });
        return null;
      }
      const generation = published;
      set({ archiveStatus: 'exporting', archiveDetail: 'Canonicalizing and hashing the complete portable ZIP…' });
      try {
        const archive = await encodeRunBundle(manifest, bytes);
        if (published === generation) set({ archiveStatus: 'exported', archiveDetail: `Exported ${manifest.id} (${archive.byteLength} bytes).` });
        return archive;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (published === generation) set({ archiveStatus: 'error', archiveDetail: detail });
        return null;
      }
    },
    async importRunBundle(bytes) {
      set({ archiveStatus: 'importing', archiveDetail: 'Validating ZIP layout, canonical manifest, relationships, and every artifact…' });
      let bundle: VerifiedRunBundle;
      try {
        bundle = await decodeRunBundle(bytes);
      } catch (error) {
        set({ archiveStatus: 'error', archiveDetail: error instanceof Error ? error.message : String(error) });
        return;
      }
      const manifest = bundle.manifest;
      const config = manifest.configuration;
      const spec: GenerationSpec = {
        grid: { rows: config.rows, cols: config.cols, cellSizeM: config.cellSizeM, seed: config.seed, bbox: { ...config.bbox } },
        env: { ...config.environment },
        weather: { field: bundle.weather.field, identity: { id: bundle.weather.providerId, mode: 'captured', validTimesMs: [...manifest.providers.weather.validTimesMs] } },
        terrainWind: null,
        tuning: { spreadScale: config.tuning.spreadScale, maxSpreadProb: config.tuning.maxSpreadProb, minutesPerTick: config.tuning.minutesPerTick },
        factorOverrides: Object.fromEntries(Object.entries(config.factorOverrides).map(([id, factor]) => [id, { ...factor }])),
        spottingEnabled: config.spottingEnabled,
        profile: 'imported-replay',
        profileId: manifest.id,
        importedBundle: bundle,
      };
      begin(spec);
      await generationCompletion;
      if (failed?.spec.importedBundle === bundle) {
        const detail = useSimStore.getState().engineDetail;
        const replacement = failed;
        restorePublished(replacement);
        set({ archiveStatus: 'error', archiveDetail: detail });
      }
    },
    setViewBbox(bbox) { set({ viewBbox: bbox }); },
    igniteAtLngLat(lng, lat) { if (!interactive() || !published) return; const cell = published.engine.grid.lngLatToCell(lng, lat); if (cell) published.engine.ignite(cell.row, cell.col); },
    rerollSeed() {
      const base = published ?? failed ?? preparing;
      if (!base) return;
      weatherToken++;
      rebuild(gridConfigFromBBox(base.engine.grid.bbox, (Math.random() * 0x7fffffff) | 0, base.engine.grid.cols));
    },
    captureViewArea() { const base = published ?? failed ?? preparing; const bbox = get().viewBbox; if (base && bbox) rebuild(gridConfigFromBBox(bbox, base.engine.grid.seed)); },
    retryElevation() { const base = failed ?? published ?? preparing; if (base) rebuild({ ...base.spec.grid, bbox: { ...base.spec.grid.bbox } }); },
    enterEnsembleMode() {
      if (!interactive() || !published) return;
      get().exitDetectionsMode();
      get().pause();
      const coverage = weatherCoverageMinutes(published.engine.environmentField);
      const presets = horizonPresetAvailability(coverage);
      const preferred = presets.find((p) => p.minutes === DEFAULT_HORIZON_MINUTES && p.available) ?? presets.find((p) => p.available);
      ensembleGenerationId = published.id;
      set({
        mode: 'ensemble', ensembleIgnitionCells: [], ensembleHorizonPresets: presets,
        ensembleHorizonMinutes: preferred?.minutes ?? DEFAULT_HORIZON_MINUTES, ensembleMemberCount: DEFAULT_MEMBER_COUNT,
        ensembleStatus: 'idle', ensembleProgress: null, ensembleError: null, ensembleAggregate: null, ensembleManifest: null,
        ensembleLayer: 'probability', ensembleArrivalQuantile: 'p50',
      });
      simEvents.emit('invalidate');
    },
    exitEnsembleMode() {
      ensembleAbort?.abort();
      ensembleAbort = null;
      ensembleGenerationId = null;
      set({ mode: 'live', ensembleIgnitionCells: [], ensembleStatus: 'idle', ensembleProgress: null, ensembleError: null, ensembleAggregate: null, ensembleManifest: null });
      simEvents.emit('invalidate');
    },
    toggleEnsembleIgnitionAtLngLat(lng, lat) {
      if (get().mode !== 'ensemble' || get().ensembleStatus === 'running' || !interactive() || !published) return;
      const { grid } = published.engine;
      const cellRC = grid.lngLatToCell(lng, lat);
      if (!cellRC) return;
      const cell = grid.idx(cellRC.row, cellRC.col);
      const current = get().ensembleIgnitionCells;
      if (current.includes(cell)) { set({ ensembleIgnitionCells: current.filter((c) => c !== cell) }); simEvents.emit('invalidate'); return; }
      if (grid.state[cell] !== CellState.Fuel || FUEL_BURNABLE[grid.fuel[cell]] === 0) return;
      set({ ensembleIgnitionCells: [...current, cell].sort((a, b) => a - b) });
      simEvents.emit('invalidate');
    },
    setEnsembleHorizonMinutes(minutes) {
      if (get().ensembleStatus === 'running') return;
      const preset = get().ensembleHorizonPresets.find((p) => p.minutes === minutes);
      if (!preset?.available) return;
      set({ ensembleHorizonMinutes: minutes });
    },
    setEnsembleMemberCount(count) {
      if (get().ensembleStatus === 'running' || !(MEMBER_COUNT_PRESETS as readonly number[]).includes(count)) return;
      set({ ensembleMemberCount: count });
    },
    setEnsembleLayer(layer) { if (layer !== get().ensembleLayer) { set({ ensembleLayer: layer }); simEvents.emit('invalidate'); } },
    setEnsembleArrivalQuantile(quantile) { if (quantile !== get().ensembleArrivalQuantile) { set({ ensembleArrivalQuantile: quantile }); simEvents.emit('invalidate'); } },
    async runEnsemble() {
      if (get().mode !== 'ensemble' || !interactive() || !published || get().ensembleStatus === 'running') return;
      const generation = published;
      if (ensembleGenerationId !== generation.id) { set({ ensembleError: 'The published generation changed; re-enter Ensemble mode.' }); return; }
      const ignitionCells = get().ensembleIgnitionCells;
      if (ignitionCells.length === 0) { set({ ensembleError: 'Place at least one ignition marker before running.' }); return; }
      const runManifest = generation.manifest;
      if (!runManifest) { set({ ensembleStatus: 'error', ensembleError: 'Published generation has no complete run manifest.' }); return; }
      let snapshot: EnsembleSnapshot;
      let scenario: EnsembleScenario;
      try {
        snapshot = ensembleSnapshotFromGeneration(generation);
        scenario = ensembleScenarioNow(ignitionCells, get().ensembleHorizonMinutes, generation.engine.tuning.minutesPerTick);
      } catch (error) { set({ ensembleStatus: 'error', ensembleError: error instanceof Error ? error.message : String(error) }); return; }
      const memberSeeds = deriveMemberSeeds(snapshot.seed, get().ensembleMemberCount);
      ensembleAbort?.abort();
      const controller = new AbortController();
      ensembleAbort = controller;
      set({ ensembleStatus: 'running', ensembleProgress: { completed: 0, total: memberSeeds.length }, ensembleError: null, ensembleAggregate: null, ensembleManifest: null });
      simEvents.emit('invalidate');
      try {
        const members = await runEnsembleMembers(snapshot, scenario, memberSeeds, {
          signal: controller.signal,
          onProgress: (completed, total) => { if (ensembleAbort === controller) set({ ensembleProgress: { completed, total } }); },
        });
        if (ensembleAbort !== controller) return;
        const aggregate = aggregateEnsembleMembers(members, snapshot.rows * snapshot.cols, memberSeeds.length);
        const ensembleManifest = await buildEnsembleManifest({ runManifest, grid: { rows: snapshot.rows, cols: snapshot.cols }, scenario, memberSeeds, aggregate });
        set({ ensembleStatus: 'complete', ensembleAggregate: aggregate, ensembleManifest, ensembleProgress: { completed: memberSeeds.length, total: memberSeeds.length } });
        simEvents.emit('invalidate');
      } catch (error) {
        if (ensembleAbort !== controller) return;
        set({ ensembleStatus: 'idle', ensembleProgress: null, ensembleError: error instanceof Error ? error.message : String(error) });
      }
    },
    cancelEnsemble() { ensembleAbort?.abort(); },
    exportEnsembleManifest() { const manifest = get().ensembleManifest; return manifest ? canonicalJson(manifest) : null; },
    async importEnsembleManifest(bytes) {
      if (get().mode !== 'ensemble' || !interactive() || !published) { set({ ensembleError: 'Enter Ensemble mode against the matching published generation before replaying a manifest.' }); return; }
      const generation = published;
      const runManifest = generation.manifest;
      if (!runManifest) { set({ ensembleStatus: 'error', ensembleError: 'Published generation has no complete run manifest.' }); return; }
      let manifest: EnsembleManifest;
      try {
        const text = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        manifest = parseEnsembleManifest(JSON.parse(text));
        await assertEnsembleReplayGeneration(manifest, runManifest);
      } catch (error) { set({ ensembleStatus: 'error', ensembleError: error instanceof Error ? error.message : String(error) }); return; }
      ensembleAbort?.abort();
      const controller = new AbortController();
      ensembleAbort = controller;
      set({
        ensembleIgnitionCells: [...manifest.scenario.ignitionCells], ensembleHorizonMinutes: manifest.scenario.horizonMinutes, ensembleMemberCount: manifest.memberCount,
        ensembleStatus: 'running', ensembleProgress: { completed: 0, total: manifest.memberCount }, ensembleError: null, ensembleAggregate: null, ensembleManifest: null,
      });
      simEvents.emit('invalidate');
      try {
        const snapshot = ensembleSnapshotFromGeneration(generation);
        const members = await runEnsembleMembers(snapshot, manifest.scenario, manifest.memberSeeds, {
          signal: controller.signal,
          onProgress: (completed, total) => { if (ensembleAbort === controller) set({ ensembleProgress: { completed, total } }); },
        });
        if (ensembleAbort !== controller) return;
        const aggregate = aggregateEnsembleMembers(members, snapshot.rows * snapshot.cols, manifest.memberCount);
        const replayManifest = await buildEnsembleManifest({ runManifest, grid: manifest.grid, scenario: manifest.scenario, memberSeeds: manifest.memberSeeds, aggregate, createdMs: manifest.createdMs });
        const matched = (['probability', 'arrivalP10', 'arrivalP50', 'arrivalP90'] as const).every((key) => replayManifest.aggregates[key].sha256 === manifest.aggregates[key].sha256);
        set({
          ensembleStatus: 'complete', ensembleAggregate: aggregate, ensembleManifest: replayManifest,
          ensembleProgress: { completed: manifest.memberCount, total: manifest.memberCount },
          ensembleError: matched ? null : 'Replay diverged from the recorded manifest aggregate hashes.',
        });
        simEvents.emit('invalidate');
      } catch (error) {
        if (ensembleAbort !== controller) return;
        set({ ensembleStatus: 'idle', ensembleProgress: null, ensembleError: error instanceof Error ? error.message : String(error) });
      }
    },
    enterDetectionsMode() {
      if (!interactive() || !published) return;
      get().exitEnsembleMode();
      get().pause();
      detectionGenerationId = published.id;
      detectionParsedRows = [];
      detectionMalformedRows = [];
      detectionCsvText = '';
      set({
        mode: 'detections', detectionFilters: { cutoffMs: Date.now(), includeLowConfidence: false },
        detectionCandidates: [], detectionRejectedRows: [], detectionMalformedCount: 0,
        detectionExcludedCutoffCount: 0, detectionExcludedLowConfidenceCount: 0, detectionExcludedOobCount: 0,
        detectionRowCount: 0, detectionCsvByteLength: 0, detectionStatus: 'idle', detectionError: null,
        detectionSnapshot: null, detectionConfirmSummary: null, detectionUnburnableMarkers: [],
      });
      simEvents.emit('invalidate');
    },
    exitDetectionsMode() {
      detectionGenerationId = null;
      detectionParsedRows = [];
      detectionMalformedRows = [];
      detectionCsvText = '';
      set({ mode: 'live', detectionCandidates: [], detectionRejectedRows: [], detectionStatus: 'idle', detectionError: null, detectionUnburnableMarkers: [] });
      simEvents.emit('invalidate');
    },
    async importDetectionsCsv(bytes) {
      if (get().mode !== 'detections' || !published || detectionGenerationId !== published.id) {
        set({ detectionStatus: 'error', detectionError: 'Enter Detections mode against the current published generation before importing.' });
        return;
      }
      const generation = published;
      set({ detectionStatus: 'parsing', detectionError: null });
      try {
        const text = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        const { rows, malformed } = parseFirmsCsv(text);
        if (published !== generation || detectionGenerationId !== generation.id) return;
        detectionParsedRows = rows;
        detectionMalformedRows = malformed;
        detectionCsvText = text;
        const filters: DetectionFilters = { cutoffMs: Date.now(), includeLowConfidence: get().detectionFilters.includeLowConfidence };
        const filtered = filterFirmsRows(rows, generation.engine.grid, filters);
        set({
          detectionFilters: filters, detectionCandidates: filtered.candidates, detectionRejectedRows: [],
          detectionMalformedCount: malformed.length, detectionExcludedCutoffCount: filtered.excludedCutoff.length,
          detectionExcludedLowConfidenceCount: filtered.excludedLowConfidence.length, detectionExcludedOobCount: filtered.excludedOob.length,
          detectionCsvByteLength: new TextEncoder().encode(text).byteLength, detectionRowCount: rows.length + malformed.length,
          detectionStatus: 'ready', detectionUnburnableMarkers: [],
        });
      } catch (error) {
        if (published !== generation) return;
        set({ detectionStatus: 'error', detectionError: error instanceof Error ? error.message : String(error) });
      }
    },
    setDetectionCutoffMs(ms) {
      if (get().mode !== 'detections' || !published || detectionGenerationId !== published.id) return;
      const filters: DetectionFilters = { ...get().detectionFilters, cutoffMs: ms };
      const filtered = filterFirmsRows(detectionParsedRows, published.engine.grid, filters);
      set({
        detectionFilters: filters, detectionCandidates: filtered.candidates,
        detectionExcludedCutoffCount: filtered.excludedCutoff.length, detectionExcludedLowConfidenceCount: filtered.excludedLowConfidence.length,
        detectionExcludedOobCount: filtered.excludedOob.length,
      });
    },
    setDetectionIncludeLowConfidence(include) {
      if (get().mode !== 'detections' || !published || detectionGenerationId !== published.id) return;
      const filters: DetectionFilters = { ...get().detectionFilters, includeLowConfidence: include };
      const filtered = filterFirmsRows(detectionParsedRows, published.engine.grid, filters);
      set({
        detectionFilters: filters, detectionCandidates: filtered.candidates,
        detectionExcludedCutoffCount: filtered.excludedCutoff.length, detectionExcludedLowConfidenceCount: filtered.excludedLowConfidence.length,
        detectionExcludedOobCount: filtered.excludedOob.length,
      });
    },
    toggleDetectionCandidate(rowIndex) {
      if (get().mode !== 'detections') return;
      const current = get().detectionRejectedRows;
      set({ detectionRejectedRows: current.includes(rowIndex) ? current.filter((r) => r !== rowIndex) : [...current, rowIndex] });
    },
    async confirmDetections() {
      if (get().mode !== 'detections' || !interactive() || !published || detectionGenerationId !== published.id) {
        set({ detectionStatus: 'error', detectionError: 'The published generation changed; re-enter Detections mode.' });
        return;
      }
      const generation = published;
      const state = get();
      const filtered = filterFirmsRows(detectionParsedRows, generation.engine.grid, state.detectionFilters);
      const runManifest = generation.manifest;
      if (!runManifest) { set({ detectionStatus: 'error', detectionError: 'Published generation has no complete run manifest.' }); return; }
      const rejectedSet = new Set(state.detectionRejectedRows);
      const result = resolveDetectionConfirm({
        totalRows: filtered.candidates.length + filtered.excludedCutoff.length + filtered.excludedLowConfidence.length + filtered.excludedOob.length + detectionMalformedRows.length,
        malformed: detectionMalformedRows, excludedCutoff: filtered.excludedCutoff, excludedLowConfidence: filtered.excludedLowConfidence,
        excludedOob: filtered.excludedOob, candidates: filtered.candidates, rejectedRowIndexes: rejectedSet, grid: generation.engine.grid,
      });
      let snapshot: DetectionSnapshot;
      try {
        snapshot = await buildDetectionSnapshot({ runManifest, csvText: detectionCsvText, filters: state.detectionFilters, rowOutcomes: result.rowOutcomes, acceptedCells: result.acceptedCells });
      } catch (error) {
        set({ detectionStatus: 'error', detectionError: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (published !== generation) { set({ detectionStatus: 'error', detectionError: 'The published generation changed during confirm; nothing was applied.' }); return; }
      get().pause();
      generation.engine.resetFires();
      const { grid } = generation.engine;
      for (const cell of result.acceptedCells) generation.engine.ignite(grid.rowOf(cell), grid.colOf(cell));
      detectionGenerationId = null;
      detectionParsedRows = [];
      detectionMalformedRows = [];
      detectionCsvText = '';
      const parts = [`Applied ${result.acceptedCells.length} ignition${result.acceptedCells.length === 1 ? '' : 's'} at tick 0`];
      if (result.excludedUnburnableCount > 0) parts.push(`excluded ${result.excludedUnburnableCount} unburnable`);
      if (filtered.excludedOob.length > 0) parts.push(`${filtered.excludedOob.length} out-of-bounds`);
      set({
        mode: 'live', detectionCandidates: [], detectionRejectedRows: [], detectionStatus: 'idle', detectionError: null,
        detectionSnapshot: snapshot, detectionConfirmSummary: `${parts.join('; ')}.`, detectionUnburnableMarkers: result.excludedUnburnableMarkers,
      });
      simEvents.emit('invalidate');
    },
    exportDetectionSnapshot() { const snapshot = get().detectionSnapshot; return snapshot ? canonicalDetectionSnapshot(snapshot) : null; },
    async importDetectionSnapshot(bytes) {
      if (get().mode === 'ensemble') { set({ detectionStatus: 'error', detectionError: 'Exit Ensemble mode before replaying a Detections snapshot.' }); return; }
      if (!interactive() || !published) { set({ detectionStatus: 'error', detectionError: 'A ready published generation is required to replay a Detections snapshot.' }); return; }
      const generation = published;
      const runManifest = generation.manifest;
      if (!runManifest) { set({ detectionStatus: 'error', detectionError: 'Published generation has no complete run manifest.' }); return; }
      let snapshot: DetectionSnapshot;
      try {
        const text = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        snapshot = parseDetectionSnapshot(JSON.parse(text));
        await assertDetectionSnapshotCsvIntegrity(snapshot);
        await assertDetectionReplayGeneration(snapshot, runManifest);
      } catch (error) {
        set({ detectionStatus: 'error', detectionError: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (published !== generation) { set({ detectionStatus: 'error', detectionError: 'The published generation changed during replay; nothing was applied.' }); return; }
      get().pause();
      generation.engine.resetFires();
      const { grid } = generation.engine;
      for (const cell of snapshot.acceptedCells) generation.engine.ignite(grid.rowOf(cell), grid.colOf(cell));
      set({
        mode: 'live', detectionStatus: 'idle', detectionError: null, detectionSnapshot: snapshot,
        detectionConfirmSummary: `Replayed ${snapshot.acceptedCells.length} ignition${snapshot.acceptedCells.length === 1 ? '' : 's'} from snapshot ${snapshot.id} (generation-verified).`,
      });
      simEvents.emit('invalidate');
    },
  };
});

storeCreated = true;
watch(initial);
