import { create } from 'zustand';
import { SimulationEngine, type EnginePublicationLifecycle } from '../engine/engine';
import { bboxFromCenter, gridConfigFromBBox } from '../engine/grid';
import { computeRisk, type RiskIndex } from '../engine/risk';
import { landfireFuel, type FuelDataStatus } from '../engine/data/landfire';
import { landfireEvt, type EvtDataStatus } from '../engine/data/landfireEvt';
import { usgs3depElevation, type ElevationDataStatus } from '../engine/data/usgs3dep';
import { liveDeadFuelMoisture, type MoistureDataStatus } from '../engine/data/liveDeadFuelMoisture';
import { IndexedDbMoistureSnapshotStore, type MoistureLivePolicy, type MoistureManifest } from '../engine/data/moistureStorage';
import { IndexedDbCompleteProfileStore, verifyCompleteProfile, type CompleteProfile, type CompleteProfileConfiguration, type CompleteProfileManifest, type CompleteProfilePayloads, profileProviders } from '../engine/data/completeProfile';
import { fetchOpenMeteoField, type OpenMeteoAcquisition, type OpenMeteoEnvironmentField, type OpenMeteoForecastData } from '../engine/data/openMeteo';
import { copyPreparedProviderResult, type LayerProvider, type PreparedProviderResult, type ProviderSet, type SourceMode } from '../engine/data/providers';
import { canonicalJson, ENGINE_IDENTITY, finalizeRunManifest, type NormalizedArtifactName, type RunArtifactIdentity, type RunManifest, type RunManifestDraft, type RunProviderProvenance } from '../engine/data/runManifest';
import { exportRunBundle as encodeRunBundle, importRunBundle as decodeRunBundle, type VerifiedRunBundle } from '../engine/data/runBundle';
import { FBFM40_ALBINI_APPROXIMATION_DISCLOSURE, type EmberEvent } from '../engine/spotting';
import { ConstantEnvironmentField, DEFAULT_ENV, REFERENCE_CELL_M } from '../engine/types';
import type { BBox, EnvironmentField, EnvironmentState, GridConfig, TickStats } from '../engine/types';
import { buildElevationColorScale, type ElevationColorScale } from '../ui/elevationLayer';
import type { MoistureClass } from '../ui/moistureLayer';
import { simEvents } from './events';

export interface GridInfo { rows: number; cols: number; cellSizeM: number; seed: number; bbox: BBox }
export interface FactorView { id: string; label: string; description: string; sourceName: string; sourceMode: SourceMode | EngineStatus; enabled: boolean; weight: number }
export type EnvironmentMode = 'manual' | 'live';
export type WeatherStatus = 'idle' | 'loading' | 'live' | 'error';
/** `superseded` retains a prior visual run but blocks every state-advancing action. */
export type EngineStatus = 'loading' | 'ready' | 'error' | 'superseded';
export type InputProfileMode = 'live' | 'offline-fallback' | 'imported-replay';
export type DisplayMode = 'base' | 'fuel' | 'elevation' | 'moisture';
export interface ManifestInputIdentity {
  readonly id: 'usgs-3dep-bare-earth' | 'landfire-lf2024-fbfm40' | 'gridmet-nbm-nelson' | 'landfire-lf2024-evt' | 'manual-environment' | 'open-meteo-forecast' | 'captured-environment';
  readonly mode: 'live' | 'captured' | 'manual';
  readonly validTimesMs: readonly number[];
}
export interface WeatherInput {
  readonly field: EnvironmentField;
  readonly identity: ManifestInputIdentity;
}

export interface SimStore {
  running: boolean; speedTps: number; stats: TickStats; env: EnvironmentState; risk: RiskIndex;
  environmentMode: EnvironmentMode; weatherStatus: WeatherStatus; weatherError: string | null; weatherSampleLabel: 'ACTIVE-FRONT MAX' | 'GRID CENTER';
  factors: FactorView[]; gridInfo: GridInfo; spreadScale: number; fuelData: FuelDataStatus; elevationData: ElevationDataStatus;
  engineStatus: EngineStatus; engineDetail: string; inputProfile: InputProfileMode; runManifest: RunManifest | null;
  elevationScale: ElevationColorScale | null; minutesPerTick: number; displayMode: DisplayMode; moistureClass: MoistureClass;
  moistureData: MoistureDataStatus; moistureLivePolicy: MoistureLivePolicy; moistureSnapshots: readonly MoistureManifest[];
  completeProfiles: readonly CompleteProfileManifest[]; captureStatus: 'idle' | 'saving' | 'saved' | 'error'; captureDetail: string;
  archiveStatus: 'idle' | 'exporting' | 'exported' | 'importing' | 'imported' | 'error'; archiveDetail: string;
  spottingEnabled: boolean; spottingData: EvtDataStatus; spottingTransportDisclosure: 'RESEARCH-ONLY · SPHERICAL-PROXY';
  spottingAlbiniApproximationDisclosure: typeof FBFM40_ALBINI_APPROXIMATION_DISCLOSURE; emberEvents: readonly EmberEvent[]; viewBbox: BBox | null;
  play(): void; pause(): void; toggleRun(): void; stepOnce(): void; resetFires(): void; setSpeed(tps: number): void;
  setEnvField(patch: Partial<EnvironmentState>): void; fetchLiveWeather(): Promise<void>; setFactorEnabled(id: string, enabled: boolean): void;
  setFactorWeight(id: string, weight: number): void; setSpreadScale(scale: number): void; setDisplayMode(mode: DisplayMode): void;
  setMoistureClass(moistureClass: MoistureClass): void; setSpottingEnabled(enabled: boolean): void; refreshMoistureSnapshots(): Promise<void>;
  replayMoistureSnapshot(id: string): void; setMoistureLivePolicy(policy: MoistureLivePolicy): void; deleteMoistureSnapshot(id: string): Promise<void>;
  refreshCompleteProfiles(): Promise<void>; saveCompleteOfflineProfile(): Promise<void>; retryLive(): void; retryOfflineFallback(profileId: string): void; cancelReplacement(): void;
  exportRunBundle(): Promise<Uint8Array | null>; importRunBundle(bytes: ArrayBuffer | Uint8Array): Promise<void>;
  setViewBbox(bbox: BBox): void; igniteAtLngLat(lng: number, lat: number): void; rerollSeed(): void; captureViewArea(): void; retryElevation(): void;
}

const DEFAULT_SEED = 1409;
const DEFAULT_CONFIG = gridConfigFromBBox(bboxFromCenter(39.762, -121.605, 12_000), DEFAULT_SEED);
const INITIAL_FUEL: FuelDataStatus = { mode: 'loading', detail: 'Fetching complete LANDFIRE FBFM40…' };
const INITIAL_ELEVATION: ElevationDataStatus = { mode: 'loading', detail: 'Fetching mandatory USGS 3DEP Bare Earth elevation…' };
const INITIAL_MOISTURE: MoistureDataStatus = { mode: 'loading', detail: 'Fetching mandatory live dead-fuel moisture…', replay: false, snapshotId: null };
const INITIAL_SPOTTING: EvtDataStatus = { mode: 'loading', detail: 'Fetching mandatory LF2024 EVT eligibility…', eligibleCells: 0, uncalibratedCells: 0 };
const ARTIFACT_NAMES = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const satisfies readonly NormalizedArtifactName[];

type ArtifactName = typeof ARTIFACT_NAMES[number];
interface GenerationPublication extends EnginePublicationLifecycle { state: 'private' | 'published' | 'superseded' }
interface GenerationSpec { readonly grid: GridConfig; readonly env: EnvironmentState; readonly weather: WeatherInput; readonly tuning: { spreadScale: number; maxSpreadProb: number }; readonly factorOverrides: Record<string, { enabled: boolean; weight: number }>; readonly spottingEnabled: boolean; readonly profile: InputProfileMode; readonly profileId: string | null; readonly importedBundle: VerifiedRunBundle | null }
interface Generation { readonly id: number; readonly retainedGenerationId: number | null; readonly publication: GenerationPublication; engine: SimulationEngine; readonly spec: GenerationSpec; providers: ProviderSet; fuel: FuelDataStatus; elevation: ElevationDataStatus; moisture: MoistureDataStatus; spotting: EvtDataStatus; status: EngineStatus; manifest: RunManifest | null; artifactBytes: Readonly<Record<string, ArrayBuffer>> | null; providerResults: CompleteProfile['providerResults'] | null; profileInputs: CompleteProfileManifest['inputs'] | null }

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
const moistureStorage = new IndexedDbMoistureSnapshotStore();
const profileStorage = new IndexedDbCompleteProfileStore();

function stopTimer(): void { if (timer !== null) { window.clearInterval(timer); timer = null; } }
function gridInfoOf(engine: SimulationEngine): GridInfo { const { grid } = engine; return { rows: grid.rows, cols: grid.cols, cellSizeM: grid.cellSizeM, seed: grid.seed, bbox: grid.bbox }; }
function factorViews(engine: SimulationEngine, environmentMode: EnvironmentMode): FactorView[] { return engine.registry.list().map((slot) => ({ id: slot.factor.id, label: slot.factor.label, description: slot.factor.description, sourceName: slot.factor.source.name, sourceMode: slot.factor.id === 'wind' || slot.factor.id === 'moisture' ? environmentMode : slot.factor.id === 'slope' && engine.readiness !== 'ready' ? engine.readiness : slot.factor.source.mode, enabled: slot.enabled, weight: slot.weight })); }
function factorOverrides(engine: SimulationEngine): Record<string, { enabled: boolean; weight: number }> { return Object.fromEntries(engine.registry.list().map((slot) => [slot.factor.id, { enabled: slot.enabled, weight: slot.weight }])); }
function configuration(spec: GenerationSpec, engine: SimulationEngine): CompleteProfileConfiguration { return { seed: engine.grid.seed, rows: engine.grid.rows, cols: engine.grid.cols, cellSizeM: engine.grid.cellSizeM, bbox: { ...engine.grid.bbox }, crs: 'EPSG:4326', environment: { ...spec.env }, tuning: { spreadScale: engine.tuning.spreadScale, maxSpreadProb: engine.tuning.maxSpreadProb, minutesPerTick: engine.tuning.minutesPerTick }, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled }; }
function expectedProfileConfiguration(spec: GenerationSpec): CompleteProfileConfiguration { return { seed: spec.grid.seed, rows: spec.grid.rows, cols: spec.grid.cols, cellSizeM: spec.grid.cellSizeM, bbox: { ...spec.grid.bbox }, crs: 'EPSG:4326', environment: { ...spec.env }, tuning: { ...spec.tuning, minutesPerTick: spec.grid.cellSizeM / REFERENCE_CELL_M }, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled }; }
function statusDetail(status: EngineStatus): string { return status === 'superseded' ? 'Preparing a private replacement; prior run is visual context only' : 'Waiting for complete declared inputs…'; }
function activeEngine(): SimulationEngine { const value = published ?? preparing ?? failed; if (!value) throw new Error('No simulation generation exists'); return value.engine; }
function interactive(): boolean { return published !== null && published.status === 'ready' && useSimStore.getState().engineStatus === 'ready'; }
function typedBytes(view: ArrayBufferView): ArrayBuffer { return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer; }
function profilePayloads(engine: SimulationEngine): CompleteProfilePayloads { const { grid } = engine; return { elevation: typedBytes(grid.elevation), fuel: typedBytes(grid.fuel), moisture1h: typedBytes(grid.deadFuelMoisture1hPct), moisture10h: typedBytes(grid.deadFuelMoisture10hPct), moisture100h: typedBytes(grid.deadFuelMoisture100hPct), evt: typedBytes(grid.evt) }; }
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
  return { field, identity: { id: 'open-meteo-forecast', mode: 'live', validTimesMs: [field.forecast.currentTimeMs, ...field.forecast.validTimesMs] } };
}
function makeSpec(grid: GridConfig, base?: Generation, patch?: Partial<Pick<GenerationSpec, 'env' | 'weather' | 'tuning' | 'factorOverrides' | 'spottingEnabled'>>): GenerationSpec {
  const engine = base?.engine;
  const env = { ...(patch?.env ?? base?.spec.env ?? engine?.env ?? DEFAULT_ENV) };
  return { grid, env, weather: patch?.weather ?? base?.spec.weather ?? manualWeather(env), tuning: { spreadScale: patch?.tuning?.spreadScale ?? base?.spec.tuning.spreadScale ?? engine?.tuning.spreadScale ?? 1, maxSpreadProb: patch?.tuning?.maxSpreadProb ?? base?.spec.tuning.maxSpreadProb ?? engine?.tuning.maxSpreadProb ?? 1 }, factorOverrides: patch?.factorOverrides ?? (engine ? factorOverrides(engine) : {}), spottingEnabled: patch?.spottingEnabled ?? base?.spec.spottingEnabled ?? engine?.spottingEnabled ?? false, profile: 'live', profileId: null, importedBundle: null };
}
function updatePending(generation: Generation): void {
  if (!storeCreated || preparing !== generation) return;
  const detail = generation.spec.profile === 'live' ? 'Preparing complete live replacement inputs…' : generation.spec.profile === 'offline-fallback' ? 'Validating explicit offline fallback profile…' : 'Validating network-isolated portable replay…';
  useSimStore.setState({ fuelData: generation.fuel, elevationData: generation.elevation, moistureData: generation.moisture, spottingData: generation.spotting, engineDetail: detail });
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
    status: 'loading' as EngineStatus,
    manifest: null,
    artifactBytes: null,
    providerResults: null,
    profileInputs: null,
  };
  const id = generation.id;
  const onFuel = (status: FuelDataStatus) => { if (generation.id !== id) return; generation.fuel = status; updatePending(generation); };
  const onElevation = (status: ElevationDataStatus) => { if (generation.id !== id) return; generation.elevation = status; updatePending(generation); };
  const onMoisture = (status: MoistureDataStatus) => { if (generation.id !== id) return; generation.moisture = status; updatePending(generation); };
  const onSpotting = (status: EvtDataStatus) => { if (generation.id !== id) return; generation.spotting = status; updatePending(generation); };
  let providers: ProviderSet;
  if (replay) {
    let load: Promise<CompleteProfile> | null = null;
    const loadProfile = () => load ??= (spec.importedBundle
      ? verifyCompleteProfile(spec.importedBundle.profile)
      : profileStorage.load(spec.profileId!)).then((profile) => {
        generation.providerResults = profile.providerResults ?? null;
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
    };
  }
  generation.providers = providers;
  generation.engine = new SimulationEngine({ grid: spec.grid, factors: [], providers, environmentField: spec.weather.field, tuning: spec.tuning, factorOverrides: spec.factorOverrides, spottingEnabled: spec.spottingEnabled, publicationLifecycle: publication });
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

function hasOpenMeteoAcquisition(field: EnvironmentField): field is EnvironmentField & { readonly forecast: OpenMeteoForecastData; readonly acquisition: OpenMeteoAcquisition } {
  return 'forecast' in field && 'acquisition' in field && field.acquisition !== null;
}

function weatherProviderResult(generation: Generation, timestamp: number): PreparedProviderResult {
  const retained = generation.providerResults?.weather;
  if (retained) return copyPreparedProviderResult(retained);
  const field = generation.spec.weather.field;
  if (hasOpenMeteoAcquisition(field)) {
    const locations = field.forecast.lattice.rows * field.forecast.lattice.cols;
    return copyPreparedProviderResult({
      providerId: 'open-meteo-forecast',
      providerVersion: 'forecast-api-v1',
      source: { name: 'Open-Meteo forecast', mode: 'live', url: field.acquisition.requestUrl },
      requestedAtMs: field.acquisition.requestedAtMs,
      retrievedAtMs: field.acquisition.retrievedAtMs,
      validTimesMs: [field.forecast.currentTimeMs, ...field.forecast.validTimesMs],
      coverage: { coveredCells: locations, totalCells: locations, percent: 100 },
      resolution: { x: generation.engine.grid.cellSizeM, y: generation.engine.grid.cellSizeM, unit: 'simulation-cell' },
      nodata: { count: 0, value: null },
      configurationIdentity: field.acquisition.requestUrl,
      rawArtifacts: [{ role: 'forecast-json', contentType: field.acquisition.contentType, sourceUrl: field.acquisition.requestUrl, bytes: field.acquisition.rawBytes }],
    });
  }
  const raw = new TextEncoder().encode(canonicalJson({ environment: generation.spec.env, validTimesMs: generation.spec.weather.identity.validTimesMs })).buffer as ArrayBuffer;
  return copyPreparedProviderResult({
    providerId: generation.spec.weather.identity.id,
    providerVersion: generation.spec.weather.identity.mode === 'live' ? 'test-forecast-field-v1' : 'manual-environment-v1',
    source: { name: generation.spec.weather.identity.mode === 'live' ? 'Open-Meteo forecast test field' : 'Operator-entered environment', mode: generation.spec.weather.identity.mode === 'live' ? 'live' : 'manual' },
    requestedAtMs: timestamp,
    retrievedAtMs: timestamp,
    validTimesMs: [...generation.spec.weather.identity.validTimesMs],
    coverage: { coveredCells: 1, totalCells: 1, percent: 100 },
    resolution: { x: 1, y: 1, unit: 'simulation-cell' },
    nodata: { count: 0, value: null },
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
  /** Extensible role registry: future providers add one prepared result here; hashing/layout are generic. */
  const prepared: Record<string, PreparedProviderResult> = {
    elevation: providersByRole.elevation.prepared?.() ?? testPreparedProvider('elevation', providersByRole.elevation, generation.engine.grid, timestamp),
    fuel: providersByRole.fuel.prepared?.() ?? testPreparedProvider('fuel', providersByRole.fuel, generation.engine.grid, timestamp),
    moisture: providersByRole.moisture.prepared?.() ?? testPreparedProvider('moisture', providersByRole.moisture, generation.engine.grid, timestamp, [generation.moisture.requestedTimeMs, generation.moisture.gridMetValidDayMs].filter((time): time is number => time != null)),
    evt: providersByRole.evt.prepared?.() ?? testPreparedProvider('evt', providersByRole.evt, generation.engine.grid, timestamp),
    weather: weatherProviderResult(generation, timestamp),
  };
  generation.providerResults = Object.freeze(Object.fromEntries(Object.entries(prepared).map(([role, value]) => [role, copyPreparedProviderResult(value)]))) as CompleteProfile['providerResults'];
  const rawPathsByRole: Record<string, string[]> = Object.fromEntries(Object.keys(prepared).map((role) => [role, []]));
  const artifacts: RunArtifactIdentity[] = [];
  const artifactBytes: Record<string, ArrayBuffer> = {};
  for (const [role, result] of Object.entries(prepared)) {
    for (let index = 0; index < result.rawArtifacts.length; index++) {
      const raw = result.rawArtifacts[index];
      const safeRole = raw.role.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'source';
      const path = `raw/${role}/${String(index + 1).padStart(2, '0')}-${safeRole}.bin`;
      const bytes = raw.bytes.slice(0);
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
  const payloads = profilePayloads(generation.engine);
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
      sourceRelationship: { providerId: prepared[role].providerId, sourceRole: role, derivedFromPaths: rawPathsByRole[role] },
    });
  }
  const manifestProviders = Object.fromEntries(Object.entries(prepared).map(([role, result]) => {
    const mode = generation.spec.profile === 'offline-fallback' ? 'captured' : result.source.mode;
    const urls = [...new Set(result.rawArtifacts.map((artifact) => artifact.sourceUrl).filter((url): url is string => Boolean(url)))];
    const value: RunProviderProvenance = {
      role,
      providerId: result.providerId,
      providerVersion: result.providerVersion,
      source: { name: result.source.name, mode, urls },
      requestedAtMs: result.requestedAtMs,
      retrievedAtMs: result.retrievedAtMs,
      validTimesMs: [...result.validTimesMs],
      coverage: { ...result.coverage },
      resolution: { ...result.resolution },
      nodata: { ...result.nodata },
      configurationIdentity: result.configurationIdentity,
    };
    return [role, value];
  }));
  const weatherTimes = [...prepared.weather.validTimesMs];
  const inputMode = (result: PreparedProviderResult): 'live' | 'captured' | 'manual' => generation.spec.profile === 'offline-fallback' ? 'captured' : result.source.mode === 'manual' ? 'manual' : 'live';
  const inputs: RunManifest['inputs'] = {
    elevation: { id: prepared.elevation.providerId, mode: inputMode(prepared.elevation), validTimesMs: [...prepared.elevation.validTimesMs] },
    fuel: { id: prepared.fuel.providerId, mode: inputMode(prepared.fuel), validTimesMs: [...prepared.fuel.validTimesMs] },
    moisture: { id: prepared.moisture.providerId, mode: inputMode(prepared.moisture), validTimesMs: [...prepared.moisture.validTimesMs] },
    evt: { id: prepared.evt.providerId, mode: inputMode(prepared.evt), validTimesMs: [...prepared.evt.validTimesMs] },
    weather: { id: prepared.weather.providerId, mode: inputMode(prepared.weather), validTimesMs: [...prepared.weather.validTimesMs] },
  };
  const normalizedArtifacts = {} as Record<ArtifactName, { sha256: string; byteLength: number }>;
  for (const name of ARTIFACT_NAMES) {
    const artifact = artifacts.find((candidate) => candidate.role === 'normalized' && candidate.name === name);
    if (!artifact) throw new Error(`Normalized artifact ${name} is unavailable.`);
    normalizedArtifacts[name] = { sha256: artifact.sha256, byteLength: artifact.byteLength };
  }
  const draft: RunManifestDraft = {
    schemaVersion: 1,
    generationId: generation.id,
    createdMs: timestamp,
    capturedAtMs: timestamp,
    inputProfile: generation.spec.profile,
    selectedProfileId: generation.spec.profileId,
    sourcePolicy: generation.spec.profile === 'offline-fallback' ? 'explicit-exact-captured-profile' : `live-only:${moistureLivePolicy}`,
    fallbackDecision: generation.spec.profile === 'offline-fallback' ? 'operator-captured-profile' : 'none',
    engine: ENGINE_IDENTITY,
    configuration: configuration(generation.spec, generation.engine),
    providers: manifestProviders,
    inputs,
    weatherTimeline: { currentTimeMs: weatherTimes[0] ?? null, validTimesMs: weatherTimes },
    freshnessPolicy: {
      enforcedAtCapture: true,
      currentAgeExemptOnReplay: true,
      limitsMs: {
        ...(generation.moisture.gridMetFreshnessLimitMs ? { gridMet: generation.moisture.gridMetFreshnessLimitMs } : {}),
        openMeteoNbm: 2 * 60 * 60 * 1_000,
      },
    },
    artifacts: normalizedArtifacts,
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
    stats: engine.stats(),
    gridInfo: gridInfoOf(engine),
    env,
    risk: computeRisk(env),
    factors: factorViews(engine, environmentMode),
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
    spottingEnabled: engine.spottingEnabled,
    spottingAlbiniApproximationDisclosure: engine.spottingAlbiniApproximationDisclosure,
    emberEvents: engine.emberEvents.entries(),
    ...(generation.spec.profile === 'imported-replay' ? { archiveStatus: 'imported' as const, archiveDetail: `Imported verified historical replay ${generation.manifest?.id ?? ''}.` } : {}),
  };
}
function watch(generation: Generation): void {
  const completion = Promise.all([generation.engine.ready, generation.engine.spottingReady]).then(
    async () => {
      if (preparing !== generation) return;
      if (generation.spec.profile !== 'live') {
        generation.fuel = { mode: 'replay', detail: 'Captured verified fuel artifact' };
        generation.elevation = { mode: 'ready', detail: 'Captured verified elevation artifact' };
        generation.moisture = { ...generation.moisture, mode: 'ready', replay: true, detail: 'Captured verified dead-fuel moisture artifacts' };
        generation.spotting = { ...generation.spotting, mode: 'ready', detail: 'Captured verified EVT eligibility artifact' };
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
      prior?.engine.dispose();
      tickOff?.();
      tickOff = generation.engine.onTick(onTick);
      useSimStore.setState(publishState(generation)); simEvents.emit('grid'); simEvents.emit('invalidate');
    },
    (error: unknown) => {
      if (preparing !== generation) return;
      generation.status = 'error'; preparing = null; failed = generation; generation.engine.dispose(); stopTimer();
      useSimStore.setState({ running: false, engineStatus: 'error', engineDetail: error instanceof Error ? error.message : String(error), inputProfile: generation.spec.profile, elevationScale: published ? buildElevationColorScale(published.engine.grid.elevation) : null });
      simEvents.emit('invalidate');
    },
  );
  generationCompletion = completion.then(() => undefined, () => undefined);
}
function onTick(stats: TickStats): void { if (!interactive() || !published) return; const engine = published.engine; const env = { ...engine.env }; useSimStore.setState({ stats, env, risk: computeRisk(env), weatherSampleLabel: engine.representativeSample === 'active-front' ? 'ACTIVE-FRONT MAX' : 'GRID CENTER', emberEvents: engine.emberEvents.entries() }); simEvents.emit('paint'); if (useSimStore.getState().running && stats.burningCount === 0 && stats.tick > 0) useSimStore.getState().pause(); }

const initial = buildGeneration(makeSpec(DEFAULT_CONFIG));
preparing = initial;

export function getEngine(): SimulationEngine { return activeEngine(); }
export function waitForGeneration(): Promise<void> { return generationCompletion; }

export const useSimStore = create<SimStore>()((set, get) => {
  const begin = (spec: GenerationSpec) => {
    stopTimer();
    if (preparing) preparing.engine.dispose();
    failed = null;
    const retained = published;
    if (retained?.engine.publicationStatus === 'published') {
      retained.status = 'superseded';
      retained.publication.state = 'superseded';
    }
    const generation = buildGeneration(spec, retained?.id ?? null);
    preparing = generation;
    set({ running: false, engineStatus: retained ? 'superseded' : 'loading', engineDetail: statusDetail(retained ? 'superseded' : 'loading'), inputProfile: spec.profile, fuelData: generation.fuel, elevationData: generation.elevation, moistureData: generation.moisture, spottingData: generation.spotting, elevationScale: retained ? buildElevationColorScale(retained.engine.grid.elevation) : null });
    watch(generation);
  };
  const rebuild = (grid: GridConfig, patch?: Partial<Pick<GenerationSpec, 'env' | 'weather' | 'tuning' | 'factorOverrides' | 'spottingEnabled'>>) => begin(makeSpec(grid, published ?? failed ?? preparing ?? undefined, patch));
  const restorePublished = (replacement: Generation) => {
    if (!published || replacement.retainedGenerationId !== published.id || published.engine.publicationStatus !== 'superseded') return;
    published.publication.state = 'published';
    published.status = 'ready';
    failed = null;
    set(publishState(published));
    simEvents.emit('invalidate');
  };
  return {
    running: false, speedTps: 10, stats: initial.engine.stats(), env: { ...initial.engine.env }, risk: computeRisk(initial.engine.env), environmentMode: 'manual', weatherStatus: 'idle', weatherError: null, weatherSampleLabel: 'GRID CENTER', factors: factorViews(initial.engine, 'manual'), gridInfo: gridInfoOf(initial.engine), spreadScale: initial.engine.tuning.spreadScale, fuelData: initial.fuel, elevationData: initial.elevation, engineStatus: 'loading', engineDetail: statusDetail('loading'), inputProfile: 'live', runManifest: null, elevationScale: null, minutesPerTick: initial.engine.tuning.minutesPerTick, displayMode: 'fuel', moistureClass: '1h', moistureData: initial.moisture, moistureLivePolicy, moistureSnapshots: [], completeProfiles: [], captureStatus: 'idle', captureDetail: '', viewBbox: initial.engine.grid.bbox, spottingEnabled: initial.engine.spottingEnabled, spottingData: initial.spotting, spottingTransportDisclosure: initial.engine.spottingDisclosure, spottingAlbiniApproximationDisclosure: initial.engine.spottingAlbiniApproximationDisclosure, emberEvents: initial.engine.emberEvents.entries(),
    archiveStatus: 'idle',
    archiveDetail: '',
    play() { if (!interactive() || get().running || !published) return; const target = published.engine; set({ running: true }); stopTimer(); timer = window.setInterval(() => { if (!interactive() || !published || published.engine !== target) { stopTimer(); if (get().running) set({ running: false }); return; } target.step(); }, Math.max(25, 1000 / get().speedTps)); },
    pause() { stopTimer(); if (get().running) set({ running: false }); },
    toggleRun() { if (!interactive()) return; get().running ? get().pause() : get().play(); },
    stepOnce() { if (interactive() && published) published.engine.step(); },
    resetFires() { if (!interactive() || !published) return; get().pause(); published.engine.resetFires(); simEvents.emit('invalidate'); },
    setSpeed(tps) { set({ speedTps: tps }); if (get().running) get().play(); },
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
    setFactorWeight(id, weight) { if (!interactive() || !published) return; const overrides = factorOverrides(published.engine); if (!overrides[id]) return; overrides[id] = { ...overrides[id], weight }; rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { factorOverrides: overrides }); },
    setSpreadScale(scale) { if (!interactive() || !published) return; rebuild({ ...published.spec.grid, bbox: { ...published.spec.grid.bbox } }, { tuning: { spreadScale: scale, maxSpreadProb: published.engine.tuning.maxSpreadProb } }); },
    setDisplayMode(mode) { if ((mode === 'elevation' || mode === 'moisture') && !published && get().displayMode !== mode) return; if (mode === get().displayMode) return; set({ displayMode: mode }); simEvents.emit('invalidate'); },
    setMoistureClass(moistureClass) { if (moistureClass !== get().moistureClass) { set({ moistureClass }); simEvents.emit('invalidate'); } },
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
        const payloads = profilePayloads(generation.engine);
        const artifacts = {} as Record<ArtifactName, { sha256: string; byteLength: number }>;
        for (const name of ARTIFACT_NAMES) artifacts[name] = { sha256: await crypto.subtle.digest('SHA-256', payloads[name]).then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')), byteLength: payloads[name].byteLength };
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
        };
        const profile: CompleteProfile = { manifest: { schemaVersion: 1, id: `cp1-${capturedAtMs}-${artifacts.elevation.sha256.slice(0, 16)}`, capturedAtMs, sourceProfile: 'live-capture', inputs: profileInputs, configuration: configuration(generation.spec, generation.engine), artifacts }, ...payloads, providerResults: generation.providerResults };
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
        weather: manualWeather(config.environment, 'captured'),
        tuning: { spreadScale: config.tuning.spreadScale, maxSpreadProb: config.tuning.maxSpreadProb },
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
  };
});

storeCreated = true;
watch(initial);
