import type { BBox, EnvironmentState, SimTuning } from '../types';
import type { WindFieldSeries } from './windField';
import { WIND_FIELD_PROVIDER_ID } from './windFieldProvider';
import { sha256 } from './moistureStorage';
import { copyPreparedProviderResult, type DataSourceRef, type PreparedProviderResult, type ProviderSet } from './providers';

export const COMPLETE_PROFILE_SCHEMA_VERSION = 1;
export const COMPLETE_PROFILE_DB_NAME = 'emberline-complete-input-profiles-v1';
export const COMPLETE_PROFILE_ARTIFACTS = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt', 'weather'] as const;
type ArtifactName = typeof COMPLETE_PROFILE_ARTIFACTS[number];

export interface CompleteProfileConfiguration {
  readonly seed: number;
  readonly rows: number;
  readonly cols: number;
  readonly cellSizeM: number;
  readonly bbox: BBox;
  readonly crs: 'EPSG:4326';
  readonly environment: EnvironmentState;
  readonly tuning: Pick<SimTuning, 'spreadScale' | 'maxSpreadProb' | 'minutesPerTick'>;
  readonly factorOverrides: Readonly<Record<string, { readonly enabled: boolean; readonly weight: number }>>;
  readonly spottingEnabled: boolean;
}

export interface CompleteProfileArtifact {
  readonly sha256: string;
  readonly byteLength: number;
}

export type CompleteProfileInputId =
  | 'usgs-3dep-bare-earth'
  | 'landfire-lf2024-fbfm40'
  | 'gridmet-nbm-nelson'
  | 'landfire-lf2024-evt'
  | 'manual-environment'
  | 'open-meteo-forecast'
  | 'captured-environment';

export interface CompleteProfileInputIdentity {
  readonly id: CompleteProfileInputId;
  readonly mode: 'live' | 'manual' | 'captured';
  readonly validTimesMs: readonly number[];
}
/** Wind input identity binds to the solved-field provider identity, never a placeholder environment id. */
export interface CompleteProfileWindInputIdentity {
  readonly id: typeof WIND_FIELD_PROVIDER_ID;
  readonly mode: 'live' | 'captured';
  readonly validTimesMs: readonly number[];
}
export interface CompleteProfileManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly capturedAtMs: number;
  readonly sourceProfile: 'live-capture';
  /** Stable provider identities and every source-valid instant, never UI detail text. */
  readonly inputs: Readonly<Record<'elevation' | 'fuel' | 'moisture' | 'evt' | 'weather', CompleteProfileInputIdentity>> & { readonly windField?: CompleteProfileWindInputIdentity };
  readonly configuration: CompleteProfileConfiguration;
  readonly artifacts: Readonly<Record<ArtifactName, CompleteProfileArtifact>> & { readonly windField?: CompleteProfileArtifact };
}

export interface CompleteProfilePayloads {
  readonly elevation: ArrayBuffer;
  readonly fuel: ArrayBuffer;
  readonly moisture1h: ArrayBuffer;
  readonly moisture10h: ArrayBuffer;
  readonly moisture100h: ArrayBuffer;
  readonly evt: ArrayBuffer;
  readonly weather: ArrayBuffer;
}

export interface CompleteProfile extends CompleteProfilePayloads {
  readonly manifest: CompleteProfileManifest;
  readonly windField?: WindFieldSeries;
  /** Canonical solved-series bytes bound to manifest.artifacts.windField. */
  readonly windFieldArtifact?: ArrayBuffer;
  /** T9 audit bytes/provenance; old T8 profiles remain parseable but are not portable. */
  readonly providerResults?: Readonly<Record<'elevation' | 'fuel' | 'moisture' | 'evt' | 'weather' | 'windField', PreparedProviderResult>>;
}
export class CompleteProfileUnavailableError extends Error {
  constructor(detail: string) { super(`COMPLETE PROFILE UNAVAILABLE: ${detail}`); this.name = 'CompleteProfileUnavailableError'; }
}

function copy(bytes: ArrayBuffer): ArrayBuffer { return bytes.slice(0); }
function validNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new CompleteProfileUnavailableError(`${label} is malformed`);
  return value;
}
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CompleteProfileUnavailableError(`${label} is malformed`);
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new CompleteProfileUnavailableError(`${label} has unsupported or missing fields`);
  }
}

const CONFIGURATION_KEYS = ['seed', 'rows', 'cols', 'cellSizeM', 'bbox', 'crs', 'environment', 'tuning', 'factorOverrides', 'spottingEnabled'] as const;
const ENVIRONMENT_KEYS = ['windSpeedMps', 'windFromDeg', 'relHumidityPct', 'airTempC'] as const;
const TUNING_KEYS = ['spreadScale', 'maxSpreadProb', 'minutesPerTick'] as const;
const SUPPORTED_FACTOR_IDS = [] as const;

function validBbox(value: unknown): BBox {
  const box = record(value, 'configuration.bbox');
  exactKeys(box, ['west', 'south', 'east', 'north'], 'configuration.bbox');
  const west = validNumber(box.west, 'configuration.bbox.west');
  const east = validNumber(box.east, 'configuration.bbox.east');
  const south = validNumber(box.south, 'configuration.bbox.south');
  const north = validNumber(box.north, 'configuration.bbox.north');
  if (!(west >= -180 && east <= 180 && south >= -90 && north <= 90 && west < east && south < north)) {
    throw new CompleteProfileUnavailableError('configuration bbox is outside WGS84 domains or has inverted bounds');
  }
  return { west, east, south, north };
}
function exactBbox(a: BBox, b: BBox): boolean { return a.west === b.west && a.east === b.east && a.south === b.south && a.north === b.north; }
function artifacts(value: unknown): Record<ArtifactName, CompleteProfileArtifact> & { readonly windField?: CompleteProfileArtifact } {
  const source = record(value, 'artifacts'); const output = {} as Record<ArtifactName, CompleteProfileArtifact> & { windField?: CompleteProfileArtifact };
  exactKeys(source, [...COMPLETE_PROFILE_ARTIFACTS, ...(source.windField === undefined ? [] : ['windField'])], 'artifacts');
  for (const name of COMPLETE_PROFILE_ARTIFACTS) {
    const artifact = record(source[name], `artifacts.${name}`);
    if (typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new CompleteProfileUnavailableError(`artifacts.${name}.sha256 is malformed`);
    const byteLength = validNumber(artifact.byteLength, `artifacts.${name}.byteLength`);
    if (!Number.isSafeInteger(byteLength) || byteLength <= 0) throw new CompleteProfileUnavailableError(`artifacts.${name}.byteLength is malformed`);
    output[name] = { sha256: artifact.sha256, byteLength };
  }
  if (source.windField !== undefined) {
    const artifact = record(source.windField, 'artifacts.windField');
    if (typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new CompleteProfileUnavailableError('artifacts.windField.sha256 is malformed');
    const byteLength = validNumber(artifact.byteLength, 'artifacts.windField.byteLength');
    if (!Number.isSafeInteger(byteLength) || byteLength <= 0) throw new CompleteProfileUnavailableError('artifacts.windField.byteLength is malformed');
    output.windField = { sha256: artifact.sha256, byteLength };
  }
  return output;
}

const INPUT_IDS: Readonly<Record<'elevation' | 'fuel' | 'moisture' | 'evt' | 'weather', readonly CompleteProfileInputId[]>> = {
  elevation: ['usgs-3dep-bare-earth'],
  fuel: ['landfire-lf2024-fbfm40'],
  moisture: ['gridmet-nbm-nelson'],
  evt: ['landfire-lf2024-evt'],
  weather: ['manual-environment', 'open-meteo-forecast', 'captured-environment'],
};

/** Shared exact runtime parser used by retained profiles and portable run bundles. */
export function parseCompleteProfileConfiguration(value: unknown): CompleteProfileConfiguration {
  const configurationSource = record(value, 'configuration');
  exactKeys(configurationSource, CONFIGURATION_KEYS, 'configuration');
  const seed = validNumber(configurationSource.seed, 'configuration.seed');
  const rows = validNumber(configurationSource.rows, 'configuration.rows');
  const cols = validNumber(configurationSource.cols, 'configuration.cols');
  const cellSizeM = validNumber(configurationSource.cellSizeM, 'configuration.cellSizeM');
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0x7fffffff || !Number.isSafeInteger(rows) || !Number.isSafeInteger(cols)
    || rows < 1 || cols < 1 || rows * cols > 2_000_000 || cellSizeM <= 0 || cellSizeM > 10_000 || configurationSource.crs !== 'EPSG:4326') {
    throw new CompleteProfileUnavailableError('configuration dimensions, seed, cell size, or CRS are malformed');
  }
  const bbox = validBbox(configurationSource.bbox);
  const midLatitudeRadians = ((bbox.north + bbox.south) * Math.PI) / 360;
  const eastWestMeters = (bbox.east - bbox.west) * 111_320 * Math.cos(midLatitudeRadians);
  const northSouthMeters = (bbox.north - bbox.south) * 111_320;
  const expectedCellSizeM = eastWestMeters / cols;
  const eastWestToleranceM = Math.max(1e-7, expectedCellSizeM * 1e-10);
  const expectedRows = Math.min(480, Math.max(48, Math.round(northSouthMeters / cellSizeM)));
  if (Math.abs(expectedCellSizeM - cellSizeM) > eastWestToleranceM || rows !== expectedRows) {
    throw new CompleteProfileUnavailableError('configuration bbox, rows, cols, and cellSizeM do not describe the same grid');
  }
  const environmentSource = record(configurationSource.environment, 'configuration.environment');
  exactKeys(environmentSource, ENVIRONMENT_KEYS, 'configuration.environment');
  const environment: EnvironmentState = {
    windSpeedMps: validNumber(environmentSource.windSpeedMps, 'configuration.environment.windSpeedMps'),
    windFromDeg: validNumber(environmentSource.windFromDeg, 'configuration.environment.windFromDeg'),
    relHumidityPct: validNumber(environmentSource.relHumidityPct, 'configuration.environment.relHumidityPct'),
    airTempC: validNumber(environmentSource.airTempC, 'configuration.environment.airTempC'),
  };
  if (environment.windSpeedMps < 0 || environment.windSpeedMps > 150 || environment.windFromDeg < 0 || environment.windFromDeg >= 360
    || environment.relHumidityPct < 0 || environment.relHumidityPct > 100 || environment.airTempC < -100 || environment.airTempC > 70) {
    throw new CompleteProfileUnavailableError('configuration.environment contains out-of-domain weather');
  }
  const tuningSource = record(configurationSource.tuning, 'configuration.tuning');
  exactKeys(tuningSource, TUNING_KEYS, 'configuration.tuning');
  const tuning = {
    spreadScale: validNumber(tuningSource.spreadScale, 'configuration.tuning.spreadScale'),
    maxSpreadProb: validNumber(tuningSource.maxSpreadProb, 'configuration.tuning.maxSpreadProb'),
    minutesPerTick: validNumber(tuningSource.minutesPerTick, 'configuration.tuning.minutesPerTick'),
  };
  if (tuning.spreadScale <= 0 || tuning.spreadScale > 100 || tuning.maxSpreadProb <= 0 || tuning.maxSpreadProb > 1 || tuning.minutesPerTick <= 0 || tuning.minutesPerTick > 1_440) {
    throw new CompleteProfileUnavailableError('configuration.tuning contains out-of-domain values');
  }
  const overrides = record(configurationSource.factorOverrides, 'configuration.factorOverrides');
  exactKeys(overrides, SUPPORTED_FACTOR_IDS, 'configuration.factorOverrides');
  const factorOverrides: Record<string, { enabled: boolean; weight: number }> = {};
  for (const id of SUPPORTED_FACTOR_IDS) {
    const factor = record(overrides[id], `configuration.factorOverrides.${id}`);
    exactKeys(factor, ['enabled', 'weight'], `configuration.factorOverrides.${id}`);
    const weight = validNumber(factor.weight, `configuration.factorOverrides.${id}.weight`);
    if (typeof factor.enabled !== 'boolean' || weight < 0 || weight > 10) throw new CompleteProfileUnavailableError(`configuration.factorOverrides.${id} is malformed`);
    factorOverrides[id] = { enabled: factor.enabled, weight };
  }
  if (typeof configurationSource.spottingEnabled !== 'boolean') throw new CompleteProfileUnavailableError('configuration.spottingEnabled is malformed');
  return { seed, rows, cols, cellSizeM, bbox, crs: 'EPSG:4326', environment, tuning, factorOverrides, spottingEnabled: configurationSource.spottingEnabled };
}

/** Runtime-check persisted records before they are allowed to construct an engine. */
export function parseCompleteProfileManifest(value: unknown): CompleteProfileManifest {
  const source = record(value, 'manifest');
  if (source.schemaVersion !== COMPLETE_PROFILE_SCHEMA_VERSION || typeof source.id !== 'string' || !/^cp1-[0-9]+-[a-f0-9]{16}$/.test(source.id)) throw new CompleteProfileUnavailableError('manifest identity is malformed');
  const capturedAtMs = validNumber(source.capturedAtMs, 'capturedAtMs');
  if (!Number.isSafeInteger(capturedAtMs)) throw new CompleteProfileUnavailableError('capturedAtMs is malformed');
  if (source.sourceProfile !== 'live-capture') throw new CompleteProfileUnavailableError('profile did not originate from a live capture');
  const inputsSource = record(source.inputs, 'inputs');
  exactKeys(inputsSource, ['elevation', 'fuel', 'moisture', 'evt', 'weather', ...(inputsSource.windField === undefined ? [] : ['windField'])], 'inputs');
  const inputs = {} as Record<'elevation' | 'fuel' | 'moisture' | 'evt' | 'weather', CompleteProfileInputIdentity> & { windField?: CompleteProfileWindInputIdentity };
  for (const name of ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const) {
    const input = record(inputsSource[name], `inputs.${name}`);
    if (typeof input.id !== 'string' || !INPUT_IDS[name].includes(input.id as CompleteProfileInputId) || (input.mode !== 'live' && input.mode !== 'manual' && input.mode !== 'captured') || !Array.isArray(input.validTimesMs)) throw new CompleteProfileUnavailableError(`inputs.${name} is malformed`);
    const validTimesMs = input.validTimesMs.map((time, index) => {
      const value = validNumber(time, `inputs.${name}.validTimesMs[${index}]`);
      if (!Number.isSafeInteger(value)) throw new CompleteProfileUnavailableError(`inputs.${name}.validTimesMs[${index}] is malformed`);
      return value;
    });
    inputs[name] = { id: input.id as CompleteProfileInputId, mode: input.mode, validTimesMs };
  }
  if (inputsSource.windField !== undefined) {
    const input = record(inputsSource.windField, 'inputs.windField');
    if (input.id !== WIND_FIELD_PROVIDER_ID || (input.mode !== 'live' && input.mode !== 'captured') || !Array.isArray(input.validTimesMs)) throw new CompleteProfileUnavailableError('inputs.windField identity does not bind the wind provider');
    inputs.windField = { id: WIND_FIELD_PROVIDER_ID, mode: input.mode, validTimesMs: input.validTimesMs.map((time, index) => { const parsed = validNumber(time, `inputs.windField.validTimesMs[${index}]`); if (!Number.isSafeInteger(parsed)) throw new CompleteProfileUnavailableError(`inputs.windField.validTimesMs[${index}] is malformed`); return parsed; }) };
  }
  const configuration = parseCompleteProfileConfiguration(source.configuration);
  const parsedArtifacts = artifacts(source.artifacts);
  const hasWindInput = inputs.windField !== undefined;
  const hasWindArtifact = parsedArtifacts.windField !== undefined;
  if (hasWindInput !== hasWindArtifact) throw new CompleteProfileUnavailableError('wind input and wind artifact declarations must have exact parity');
  return { schemaVersion: 1, id: source.id, capturedAtMs, sourceProfile: 'live-capture', inputs, configuration, artifacts: parsedArtifacts };
}

function cloneWindSeries(series: WindFieldSeries): WindFieldSeries {
  return Object.freeze({ ...series, validTimesMs: Object.freeze([...series.validTimesMs]), frames: Object.freeze(series.frames.map((frame) => Object.freeze({ ...frame, eastMps: new Float32Array(frame.eastMps), northMps: new Float32Array(frame.northMps), verticalMps: new Float32Array(frame.verticalMps) }))), diagnostics: Object.freeze(series.diagnostics.map((diagnostic) => Object.freeze({ ...diagnostic, mesh: Object.freeze({ ...diagnostic.mesh, levelFractions: Object.freeze([...diagnostic.mesh.levelFractions]) }), boundary: Object.freeze({ ...diagnostic.boundary }), weights: Object.freeze({ ...diagnostic.weights }), solver: Object.freeze({ ...diagnostic.solver }) }))) });
}
function validateWindSeries(series: WindFieldSeries, expectedTimes: readonly number[]): void {
  if (series.rows < 1 || series.cols < 1 || series.cellCount !== series.rows * series.cols || series.frames.length !== 25 || series.validTimesMs.length !== 25 || series.diagnostics.length !== 25) throw new CompleteProfileUnavailableError('wind field must contain exactly 25 frames with one diagnostic per frame');
  if (expectedTimes.length !== 25 || expectedTimes.some((time, index) => time !== series.validTimesMs[index])) throw new CompleteProfileUnavailableError('wind field valid times do not match manifest');
  for (let index = 0; index < series.frames.length; index++) {
    const frame = series.frames[index];
    if (frame.validTimeMs !== series.validTimesMs[index] || frame.levels < 2 || frame.eastMps.length !== series.cellCount || frame.northMps.length !== series.cellCount || frame.verticalMps.length !== series.cellCount * frame.levels) throw new CompleteProfileUnavailableError(`wind frame ${index} geometry is invalid`);
    for (const value of [...frame.eastMps, ...frame.northMps, ...frame.verticalMps]) if (!Number.isFinite(value)) throw new CompleteProfileUnavailableError(`wind frame ${index} contains non-finite values`);
    const diagnostic = series.diagnostics[index];
    if (!diagnostic.converged || !Number.isFinite(diagnostic.residualLInf) || diagnostic.residualLInf < 0 || diagnostic.mesh.rows !== series.rows || diagnostic.mesh.cols !== series.cols || diagnostic.mesh.levels !== frame.levels || diagnostic.mesh.levelFractions.length !== frame.levels || diagnostic.mesh.levelFractions[0] !== 0 || diagnostic.mesh.levelFractions.at(-1) !== 1 || !(diagnostic.mesh.topHeightM > 0) || !Number.isFinite(diagnostic.mesh.topHeightM)) throw new CompleteProfileUnavailableError(`wind diagnostic ${index} is invalid`);
  }
  if (typeof series.provenance.methodVersion !== 'string' || series.provenance.methodVersion.length === 0 || series.provenance.heightM !== 10 || typeof series.provenance.equation !== 'string' || typeof series.provenance.boundary !== 'string') throw new CompleteProfileUnavailableError('wind provenance is incomplete or untrusted');
}
function assertWindArtifactBinding(series: WindFieldSeries, bytes: ArrayBuffer): void {
  let parsed: any;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new CompleteProfileUnavailableError('wind solved-series artifact is not valid JSON'); }
  if (parsed.rows !== series.rows || parsed.cols !== series.cols || parsed.cellCount !== series.cellCount || JSON.stringify(parsed.validTimesMs) !== JSON.stringify(series.validTimesMs) || JSON.stringify(parsed.diagnostics) !== JSON.stringify(series.diagnostics) || JSON.stringify(parsed.provenance) !== JSON.stringify(series.provenance) || !Array.isArray(parsed.frames) || parsed.frames.length !== series.frames.length) throw new CompleteProfileUnavailableError('wind solved-series artifact does not bind the published series');
  for (let index = 0; index < series.frames.length; index++) {
    const expected = series.frames[index];
    const actual = parsed.frames[index];
    if (actual.validTimeMs !== expected.validTimeMs || actual.levels !== expected.levels || JSON.stringify(actual.eastMps) !== JSON.stringify([...expected.eastMps]) || JSON.stringify(actual.northMps) !== JSON.stringify([...expected.northMps]) || JSON.stringify(actual.verticalMps) !== JSON.stringify([...expected.verticalMps])) throw new CompleteProfileUnavailableError(`wind frame ${index} does not bind its artifact`);
  }
}
export async function verifyCompleteProfile(profile: CompleteProfile): Promise<CompleteProfile> {
  const manifest = parseCompleteProfileManifest(profile.manifest);
  const cells = manifest.configuration.rows * manifest.configuration.cols;
  const expectedBytes: Record<ArtifactName, number> = { elevation: cells * Float32Array.BYTES_PER_ELEMENT, fuel: cells, moisture1h: cells * Float32Array.BYTES_PER_ELEMENT, moisture10h: cells * Float32Array.BYTES_PER_ELEMENT, moisture100h: cells * Float32Array.BYTES_PER_ELEMENT, evt: cells * Int16Array.BYTES_PER_ELEMENT, weather: manifest.artifacts.weather.byteLength };
  for (const name of COMPLETE_PROFILE_ARTIFACTS) {
    const bytes = profile[name]; const artifact = manifest.artifacts[name];
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== expectedBytes[name] || bytes.byteLength !== artifact.byteLength || await sha256(bytes) !== artifact.sha256) throw new CompleteProfileUnavailableError(`artifact ${name} is missing or corrupt`);
  }
  const hasWindManifest = manifest.inputs.windField !== undefined && manifest.artifacts.windField !== undefined;
  if (hasWindManifest !== (profile.windField !== undefined) || hasWindManifest !== (profile.windFieldArtifact !== undefined)) throw new CompleteProfileUnavailableError('wind field, artifact, and manifest declarations must have exact parity');
  if (hasWindManifest) {
    validateWindSeries(profile.windField!, manifest.inputs.windField!.validTimesMs);
    const artifact = manifest.artifacts.windField!;
    if (profile.windFieldArtifact!.byteLength !== artifact.byteLength || await sha256(profile.windFieldArtifact!) !== artifact.sha256) throw new CompleteProfileUnavailableError('wind solved-series artifact is missing or corrupt');
  }
  const providerResults = profile.providerResults
    ? Object.freeze(Object.fromEntries(Object.entries(profile.providerResults).map(([role, result]) => [role, copyPreparedProviderResult(result)]))) as CompleteProfile['providerResults']
    : undefined;
    if (hasWindManifest) assertWindArtifactBinding(profile.windField!, profile.windFieldArtifact!);
  if (hasWindManifest) {
    const windProvider = providerResults?.windField;
    const solved = windProvider?.rawArtifacts.find((artifact) => artifact.role === 'solved-series');
    if (!windProvider || !solved || solved.bytes.byteLength !== profile.windFieldArtifact!.byteLength || await sha256(solved.bytes) !== manifest.artifacts.windField!.sha256) throw new CompleteProfileUnavailableError('wind provider provenance does not bind solved-series artifact');
    if (windProvider.providerId !== manifest.inputs.windField!.id) throw new CompleteProfileUnavailableError('wind manifest input identity does not bind the wind provider identity');
  } else if (providerResults?.windField) throw new CompleteProfileUnavailableError('orphan wind provider provenance');
  return { manifest, elevation: copy(profile.elevation), fuel: copy(profile.fuel), moisture1h: copy(profile.moisture1h), moisture10h: copy(profile.moisture10h), moisture100h: copy(profile.moisture100h), evt: copy(profile.evt), weather: copy(profile.weather), ...(profile.windField ? { windField: cloneWindSeries(profile.windField) } : {}), ...(profile.windFieldArtifact ? { windFieldArtifact: copy(profile.windFieldArtifact) } : {}), ...(providerResults ? { providerResults } : {}) };
}
export function exactProfileConfiguration(a: CompleteProfileConfiguration, b: CompleteProfileConfiguration): boolean {
  return a.seed === b.seed && a.rows === b.rows && a.cols === b.cols && a.cellSizeM === b.cellSizeM && a.crs === b.crs && exactBbox(a.bbox, b.bbox)
    && JSON.stringify(a.environment) === JSON.stringify(b.environment) && JSON.stringify(a.tuning) === JSON.stringify(b.tuning)
    && JSON.stringify(a.factorOverrides) === JSON.stringify(b.factorOverrides) && a.spottingEnabled === b.spottingEnabled;
}

export interface CompleteProfileStore { save(profile: CompleteProfile): Promise<void>; load(id: string): Promise<CompleteProfile>; list(): Promise<readonly CompleteProfileManifest[]>; delete(id: string): Promise<void> }
export class MemoryCompleteProfileStore implements CompleteProfileStore {
  readonly profiles = new Map<string, CompleteProfile>();
  async save(profile: CompleteProfile): Promise<void> { const verified = await verifyCompleteProfile(profile); this.profiles.set(verified.manifest.id, verified); }
  async load(id: string): Promise<CompleteProfile> { const profile = this.profiles.get(id); if (!profile) throw new CompleteProfileUnavailableError('profile is missing or evicted'); return verifyCompleteProfile(profile); }
  async list(): Promise<readonly CompleteProfileManifest[]> { return [...this.profiles.values()].map((profile) => parseCompleteProfileManifest(profile.manifest)).sort((a, b) => b.capturedAtMs - a.capturedAtMs); }
  async delete(id: string): Promise<void> { this.profiles.delete(id); }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> { const { promise, resolve, reject } = Promise.withResolvers<T>(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed')); return promise; }
function transactionDone(transaction: IDBTransaction): Promise<void> { const { promise, resolve, reject } = Promise.withResolvers<void>(); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed')); transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted')); return promise; }
export class IndexedDbCompleteProfileStore implements CompleteProfileStore {
  constructor(private readonly dbName = COMPLETE_PROFILE_DB_NAME) {}
  private async database(): Promise<IDBDatabase> { if (!globalThis.indexedDB) throw new Error('IndexedDB is unavailable; complete offline profiles cannot be saved'); const request = indexedDB.open(this.dbName, 1); request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('profiles')) request.result.createObjectStore('profiles', { keyPath: 'manifest.id' }); }; return requestResult(request); }
  async save(profile: CompleteProfile): Promise<void> { const verified = await verifyCompleteProfile(profile); const db = await this.database(); try { const tx = db.transaction('profiles', 'readwrite'); const done = transactionDone(tx); tx.objectStore('profiles').put(verified); await done; } finally { db.close(); } }
  async load(id: string): Promise<CompleteProfile> { const db = await this.database(); try { const tx = db.transaction('profiles', 'readonly'); const profile = await requestResult(tx.objectStore('profiles').get(id)); await transactionDone(tx); if (!profile) throw new CompleteProfileUnavailableError('profile is missing or evicted'); return verifyCompleteProfile(profile as CompleteProfile); } finally { db.close(); } }
  async list(): Promise<readonly CompleteProfileManifest[]> { const db = await this.database(); try { const tx = db.transaction('profiles', 'readonly'); const profiles = await requestResult(tx.objectStore('profiles').getAll()) as CompleteProfile[]; await transactionDone(tx); return profiles.map((profile) => parseCompleteProfileManifest(profile.manifest)).sort((a, b) => b.capturedAtMs - a.capturedAtMs); } finally { db.close(); } }
  async delete(id: string): Promise<void> { const db = await this.database(); try { const tx = db.transaction('profiles', 'readwrite'); const done = transactionDone(tx); tx.objectStore('profiles').delete(id); await done; } finally { db.close(); } }
}

export function profileProviders(load: () => Promise<CompleteProfile>, expected: CompleteProfileConfiguration, status: (detail: string) => void, onManifest?: (manifest: CompleteProfileManifest) => void): ProviderSet {
  let loaded: Promise<CompleteProfile> | null = null;
  let resolved: CompleteProfile | null = null;
  const profile = () => loaded ??= load().then((value) => {
    if (!exactProfileConfiguration(value.manifest.configuration, expected)) throw new CompleteProfileUnavailableError('profile configuration does not exactly match the failed replacement');
    resolved = value;
    onManifest?.(value.manifest);
    return value;
  });
  const source: DataSourceRef = { name: 'Captured complete live profile', mode: 'replay', note: 'Offline fallback selected explicitly by operator' };
  const windProvider: ProviderSet['windField'] = {
    id: 'profile-wind-field',
    source,
    async fill() {
      const data = await profile();
      if (data.windField && !data.providerResults?.windField) throw new CompleteProfileUnavailableError('captured wind field lacks provider provenance');
    },
    prepared: () => resolved?.providerResults?.windField ? copyPreparedProviderResult(resolved.providerResults.windField) : null,
  };
  return {
    elevation: {
      id: 'profile-elevation', source,
      async fill(grid) { status('Validating captured complete offline profile…'); grid.elevation.set(new Float32Array((await profile()).elevation)); },
      prepared: () => resolved?.providerResults?.elevation ? copyPreparedProviderResult(resolved.providerResults.elevation) : null,
    },
    fuel: {
      id: 'profile-fuel', source,
      async fill(grid) { status('Validating captured complete offline profile…'); grid.fuel.set(new Uint8Array((await profile()).fuel)); },
      prepared: () => resolved?.providerResults?.fuel ? copyPreparedProviderResult(resolved.providerResults.fuel) : null,
    },
    deadFuelMoisture: {
      id: 'profile-moisture', source,
      async fill(grid) {
        status('Validating captured complete offline profile…');
        const data = await profile();
        grid.deadFuelMoisture1hPct.set(new Float32Array(data.moisture1h));
        grid.deadFuelMoisture10hPct.set(new Float32Array(data.moisture10h));
        grid.deadFuelMoisture100hPct.set(new Float32Array(data.moisture100h));
      },
      prepared: () => resolved?.providerResults?.moisture ? copyPreparedProviderResult(resolved.providerResults.moisture) : null,
    },
    spottingEligibility: {
      id: 'profile-evt', source,
      async fill(grid) { status('Validating captured complete offline profile…'); grid.evt.set(new Int16Array((await profile()).evt)); },
      prepared: () => resolved?.providerResults?.evt ? copyPreparedProviderResult(resolved.providerResults.evt) : null,
    },
    windField: windProvider,
  };
}
