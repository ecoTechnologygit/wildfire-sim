import type { CompleteProfileConfiguration } from './completeProfile';
import { parseCompleteProfileConfiguration } from './completeProfile';
import type { SourceMode } from './providers';
import { sha256 } from './moistureStorage';

export const RUN_MANIFEST_SCHEMA_VERSION = 1 as const;
export const ENGINE_IDENTITY = Object.freeze({
  name: 'emberline',
  version: '0.1.0',
  modelVersion: 'rothermel-1972+albini-spotting-research-v1',
});
export const GRID_NORMALIZED_ARTIFACT_NAMES = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const;
export const NORMALIZED_ARTIFACT_NAMES = [...GRID_NORMALIZED_ARTIFACT_NAMES, 'weather'] as const;
export type NormalizedArtifactName = typeof NORMALIZED_ARTIFACT_NAMES[number];
export const REQUIRED_PROVIDER_ROLES = ['elevation', 'fuel', 'moisture', 'evt', 'weather'] as const;
export type RequiredProviderRole = typeof REQUIRED_PROVIDER_ROLES[number];

export interface RunProviderProvenance {
  readonly role: string;
  readonly providerId: string;
  readonly providerVersion: string;
  readonly source: {
    readonly name: string;
    readonly mode: SourceMode | 'captured' | 'imported-replay';
    readonly urls: readonly string[];
  };
  readonly requestedAtMs: number;
  readonly retrievedAtMs: number;
  readonly validTimesMs: readonly number[];
  readonly coverage: { readonly coveredCells: number; readonly totalCells: number; readonly percent: number };
  readonly resolution: { readonly x: number; readonly y: number; readonly unit: 'm' | 'degree' | 'simulation-cell' };
  readonly nodata: { readonly count: number; readonly value: number | null };
  readonly normalization: {
    readonly decision: 'none' | 'unknown-to-barren';
    readonly affectedCells: number;
    readonly replacementValue: number | null;
  };
  readonly configurationIdentity: string;
}

export interface RunArtifactIdentity {
  readonly role: 'normalized' | 'raw';
  readonly name: string;
  readonly path: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly contentType: string;
  /** Exact URL for this raw response; normalized artifacts always use null. */
  readonly sourceUrl: string | null;
  readonly sourceRelationship: {
    readonly providerId: string;
    readonly sourceRole: string;
    readonly derivedFromPaths: readonly string[];
  };
}

export interface RunInputIdentity {
  readonly id: string;
  readonly mode: 'live' | 'captured' | 'manual';
  readonly validTimesMs: readonly number[];
}

export interface CaptureFreshnessAssertion {
  readonly providerId: string;
  readonly basis: 'none' | 'valid-time';
  readonly validTimeMs: number | null;
  readonly maxAgeMs: number | null;
}

export interface RunManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly generationId: number;
  readonly createdMs: number;
  readonly capturedAtMs: number;
  readonly inputProfile: 'live' | 'offline-fallback' | 'imported-replay';
  readonly selectedProfileId: string | null;
  readonly sourcePolicy: string;
  readonly fallbackDecision: 'none' | 'operator-captured-profile' | 'imported-bundle';
  readonly engine: typeof ENGINE_IDENTITY;
  readonly configuration: CompleteProfileConfiguration;
  readonly providers: Readonly<Record<string, RunProviderProvenance>>;
  readonly inputs: Readonly<Record<RequiredProviderRole, RunInputIdentity>> & { readonly windField?: RunInputIdentity };
  readonly weatherTimeline: { readonly currentTimeMs: number | null; readonly validTimesMs: readonly number[] };
  readonly freshnessPolicy: {
    readonly currentAgeExemptOnReplay: true;
    readonly sources: Readonly<Record<string, CaptureFreshnessAssertion>>;
  };
  readonly artifacts: Readonly<Record<NormalizedArtifactName, { readonly sha256: string; readonly byteLength: number }>>;
  readonly bundleArtifacts: readonly RunArtifactIdentity[];
  /** Optional canonical solved terrain-wind provenance; raw NBM remains a comparison artifact. */
  readonly windField?: {
    readonly methodVersion: string;
    readonly selectedWindMode: 'terrain-solved-10m';
    readonly horizonStartMs: number;
    readonly horizonEndMs: number;
    readonly frameCount: 25;
    readonly frameHashes: readonly string[];
    readonly solvedSeriesHash: string;
    rawHashes?: readonly string[];
    normalizedHashes?: readonly string[];
    sourceMetadata?: Readonly<Record<string, unknown>>;
    sourceCellIdentities?: readonly string[];
    mapping?: string;
    equations?: readonly string[];
    constants?: Readonly<Record<string, number | string>>;
    mesh?: Readonly<Record<string, unknown>>;
    boundaries?: Readonly<Record<string, string>>;
    weights?: Readonly<Record<string, number>>;
    benchmark?: { readonly device: string; readonly browser: string; readonly elapsedMs: number; readonly peakMemoryBytes: number };
    readonly convergence: { readonly maxIterations: number; readonly maxResidual: number; readonly allConverged: true };
    readonly disclosure: string;
  };
}

export type RunManifestDraft = Omit<RunManifest, 'id'>;

export class RunManifestError extends Error {
  constructor(detail: string) {
    super(`RUN MANIFEST INVALID: ${detail}`);
    this.name = 'RunManifestError';
  }
}

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RunManifestError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RunManifestError(`${label} must be finite`);
  return value;
}

function safeInteger(value: unknown, label: string): number {
  const parsed = finite(value, label);
  if (!Number.isSafeInteger(parsed)) throw new RunManifestError(`${label} must be a safe integer`);
  return parsed;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new RunManifestError(`${label} must be a non-empty string`);
  return value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new RunManifestError(`${label} has unsupported or missing fields`);
}

function times(value: unknown, label: string): number[] {
  if (!Array.isArray(value)) throw new RunManifestError(`${label} must be an array`);
  const output = value.map((item, index) => safeInteger(item, `${label}[${index}]`));
  if (output.some((item, index) => index > 0 && item <= output[index - 1])) throw new RunManifestError(`${label} must be unique and strictly increasing`);
  return output;
}

function sameValues(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function safeArtifactPath(path: string): boolean {
  return path.length <= 240 && !path.startsWith('/') && !path.startsWith('\\') && !/^[A-Za-z]:/.test(path)
    && !path.includes('\\') && path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    && /^[A-Za-z0-9._/-]+$/.test(path);
}

function safeRoleName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'source';
}

const PROVIDER_IDS: Readonly<Record<RequiredProviderRole, readonly string[]>> = {
  elevation: ['usgs-3dep-bare-earth'],
  fuel: ['landfire-lf2024-fbfm40'],
  moisture: ['gridmet-nbm-nelson'],
  evt: ['landfire-lf2024-evt'],
  weather: ['manual-environment', 'open-meteo-forecast', 'captured-environment'],
};

function parseProvider(value: unknown, key: string): RunProviderProvenance {
  const provider = plainRecord(value, `providers.${key}`);
  exactKeys(provider, ['role', 'providerId', 'providerVersion', 'source', 'requestedAtMs', 'retrievedAtMs', 'validTimesMs', 'coverage', 'resolution', 'nodata', 'normalization', 'configurationIdentity'], `providers.${key}`);
  const role = text(provider.role, `providers.${key}.role`);
  /** camelCase interior letters are allowed so the canonical `windField` role can round-trip; the leading character stays lowercase. */
  if (role !== key || !/^[a-z][a-zA-Z0-9-]*$/.test(role)) throw new RunManifestError(`providers.${key}.role does not match its canonical key`);
  const providerId = text(provider.providerId, `providers.${key}.providerId`);
  if ((REQUIRED_PROVIDER_ROLES as readonly string[]).includes(key) && !PROVIDER_IDS[key as RequiredProviderRole].includes(providerId)) throw new RunManifestError(`providers.${key}.providerId is unsupported for its role`);
  const source = plainRecord(provider.source, `providers.${key}.source`);
  exactKeys(source, ['name', 'mode', 'urls'], `providers.${key}.source`);
  const modes = ['manual', 'synthetic', 'live', 'replay', 'planned', 'captured', 'imported-replay'];
  if (!modes.includes(String(source.mode))) throw new RunManifestError(`providers.${key}.source.mode is unsupported`);
  if (!Array.isArray(source.urls) || source.urls.some((url) => typeof url !== 'string' || url.length === 0) || new Set(source.urls).size !== source.urls.length) throw new RunManifestError(`providers.${key}.source.urls is malformed or duplicated`);
  const requestedAtMs = safeInteger(provider.requestedAtMs, `providers.${key}.requestedAtMs`);
  const retrievedAtMs = safeInteger(provider.retrievedAtMs, `providers.${key}.retrievedAtMs`);
  if (requestedAtMs < 0 || retrievedAtMs < requestedAtMs) throw new RunManifestError(`providers.${key} request/retrieval order is invalid`);
  const coverage = plainRecord(provider.coverage, `providers.${key}.coverage`);
  exactKeys(coverage, ['coveredCells', 'totalCells', 'percent'], `providers.${key}.coverage`);
  const coveredCells = safeInteger(coverage.coveredCells, `providers.${key}.coverage.coveredCells`);
  const totalCells = safeInteger(coverage.totalCells, `providers.${key}.coverage.totalCells`);
  const percent = finite(coverage.percent, `providers.${key}.coverage.percent`);
  if (totalCells <= 0 || coveredCells !== totalCells || percent !== 100) throw new RunManifestError(`providers.${key} coverage is incomplete`);
  const resolution = plainRecord(provider.resolution, `providers.${key}.resolution`);
  exactKeys(resolution, ['x', 'y', 'unit'], `providers.${key}.resolution`);
  const x = finite(resolution.x, `providers.${key}.resolution.x`);
  const y = finite(resolution.y, `providers.${key}.resolution.y`);
  if (x <= 0 || y <= 0 || !['m', 'degree', 'simulation-cell'].includes(String(resolution.unit))) throw new RunManifestError(`providers.${key}.resolution is invalid`);
  const nodata = plainRecord(provider.nodata, `providers.${key}.nodata`);
  exactKeys(nodata, ['count', 'value'], `providers.${key}.nodata`);
  const count = safeInteger(nodata.count, `providers.${key}.nodata.count`);
  const nodataValue = nodata.value === null ? null : finite(nodata.value, `providers.${key}.nodata.value`);
  if (count < 0 || count > totalCells) throw new RunManifestError(`providers.${key}.nodata.count contradicts coverage totals`);
  const normalization = plainRecord(provider.normalization, `providers.${key}.normalization`);
  exactKeys(normalization, ['decision', 'affectedCells', 'replacementValue'], `providers.${key}.normalization`);
  if (normalization.decision !== 'none' && normalization.decision !== 'unknown-to-barren') throw new RunManifestError(`providers.${key}.normalization.decision is unsupported`);
  const affectedCells = safeInteger(normalization.affectedCells, `providers.${key}.normalization.affectedCells`);
  const replacementValue = normalization.replacementValue === null ? null : finite(normalization.replacementValue, `providers.${key}.normalization.replacementValue`);
  if (affectedCells < 0 || affectedCells > totalCells) throw new RunManifestError(`providers.${key}.normalization.affectedCells is invalid`);
  if (normalization.decision === 'none' && (affectedCells !== 0 || replacementValue !== null)) throw new RunManifestError(`providers.${key}.normalization none decision is contradictory`);
  if (normalization.decision === 'unknown-to-barren' && (key !== 'fuel' || affectedCells !== count || replacementValue !== 99)) throw new RunManifestError(`providers.${key}.normalization unknown-to-barren decision is untruthful`);
  if (key === 'fuel' && count > 0 && normalization.decision !== 'unknown-to-barren') throw new RunManifestError('providers.fuel does not disclose unknown-to-barren normalization');
  if (key !== 'fuel' && count !== 0) throw new RunManifestError(`providers.${key}.nodata contradicts complete role coverage`);
  return {
    role,
    providerId,
    providerVersion: text(provider.providerVersion, `providers.${key}.providerVersion`),
    source: { name: text(source.name, `providers.${key}.source.name`), mode: source.mode as RunProviderProvenance['source']['mode'], urls: [...source.urls] as string[] },
    requestedAtMs,
    retrievedAtMs,
    validTimesMs: times(provider.validTimesMs, `providers.${key}.validTimesMs`),
    coverage: { coveredCells, totalCells, percent },
    resolution: { x, y, unit: resolution.unit as RunProviderProvenance['resolution']['unit'] },
    nodata: { count, value: nodataValue },
    normalization: { decision: normalization.decision, affectedCells, replacementValue } as RunProviderProvenance['normalization'],
    configurationIdentity: text(provider.configurationIdentity, `providers.${key}.configurationIdentity`),
  };
}

function parseArtifact(value: unknown, index: number): RunArtifactIdentity {
  const artifact = plainRecord(value, `bundleArtifacts[${index}]`);
  exactKeys(artifact, ['role', 'name', 'path', 'sha256', 'byteLength', 'contentType', 'sourceUrl', 'sourceRelationship'], `bundleArtifacts[${index}]`);
  if (artifact.role !== 'normalized' && artifact.role !== 'raw') throw new RunManifestError(`bundleArtifacts[${index}].role is invalid`);
  const path = text(artifact.path, `bundleArtifacts[${index}].path`);
  if (!safeArtifactPath(path) || path === 'manifest.json') throw new RunManifestError(`bundleArtifacts[${index}].path is unsafe or reserved`);
  const hash = text(artifact.sha256, `bundleArtifacts[${index}].sha256`);
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new RunManifestError(`bundleArtifacts[${index}].sha256 is malformed`);
  const byteLength = safeInteger(artifact.byteLength, `bundleArtifacts[${index}].byteLength`);
  if (byteLength <= 0) throw new RunManifestError(`bundleArtifacts[${index}].byteLength must be positive`);
  if (artifact.sourceUrl !== null && (typeof artifact.sourceUrl !== 'string' || artifact.sourceUrl.length === 0)) throw new RunManifestError(`bundleArtifacts[${index}].sourceUrl is malformed`);
  const relationship = plainRecord(artifact.sourceRelationship, `bundleArtifacts[${index}].sourceRelationship`);
  exactKeys(relationship, ['providerId', 'sourceRole', 'derivedFromPaths'], `bundleArtifacts[${index}].sourceRelationship`);
  if (!Array.isArray(relationship.derivedFromPaths) || relationship.derivedFromPaths.some((item) => typeof item !== 'string') || new Set(relationship.derivedFromPaths).size !== relationship.derivedFromPaths.length) throw new RunManifestError(`bundleArtifacts[${index}].sourceRelationship.derivedFromPaths is malformed`);
  return {
    role: artifact.role,
    name: text(artifact.name, `bundleArtifacts[${index}].name`),
    path,
    sha256: hash,
    byteLength,
    contentType: text(artifact.contentType, `bundleArtifacts[${index}].contentType`),
    sourceUrl: artifact.sourceUrl as string | null,
    sourceRelationship: {
      providerId: text(relationship.providerId, `bundleArtifacts[${index}].sourceRelationship.providerId`),
      sourceRole: text(relationship.sourceRole, `bundleArtifacts[${index}].sourceRelationship.sourceRole`),
      derivedFromPaths: [...relationship.derivedFromPaths] as string[],
    },
  };
}
const NORMALIZED_ROLE: Readonly<Record<NormalizedArtifactName, RequiredProviderRole>> = { elevation: 'elevation', fuel: 'fuel', moisture1h: 'moisture', moisture10h: 'moisture', moisture100h: 'moisture', evt: 'evt', weather: 'weather' };
const NORMALIZED_PATH: Readonly<Record<NormalizedArtifactName, string>> = { elevation: 'normalized/elevation.bin', fuel: 'normalized/fuel.bin', moisture1h: 'normalized/moisture1h.bin', moisture10h: 'normalized/moisture10h.bin', moisture100h: 'normalized/moisture100h.bin', evt: 'normalized/evt.bin', weather: 'normalized/weather.json' };
const NORMALIZED_CONTENT_TYPE: Readonly<Record<NormalizedArtifactName, string>> = { elevation: 'application/vnd.emberline.float32-array', fuel: 'application/vnd.emberline.uint8-array', moisture1h: 'application/vnd.emberline.float32-array', moisture10h: 'application/vnd.emberline.float32-array', moisture100h: 'application/vnd.emberline.float32-array', evt: 'application/vnd.emberline.int16-array', weather: 'application/vnd.emberline.weather+json' };
function parseWindField(value: unknown): RunManifest['windField'] {
  if (value === undefined) return undefined;
  const wind = plainRecord(value, 'windField');
  const keys = ['methodVersion', 'selectedWindMode', 'horizonStartMs', 'horizonEndMs', 'frameCount', 'frameHashes', 'solvedSeriesHash', 'convergence', 'disclosure', 'rawHashes', 'normalizedHashes', 'sourceMetadata', 'sourceCellIdentities', 'mapping', 'equations', 'constants', 'mesh', 'boundaries', 'weights', 'benchmark'];
  if (Object.keys(wind).some((key) => !keys.includes(key))) throw new RunManifestError('windField has unsupported fields');
  const methodVersion = text(wind.methodVersion, 'windField.methodVersion');
  if (wind.selectedWindMode !== 'terrain-solved-10m') throw new RunManifestError('windField.selectedWindMode must be terrain-solved-10m');
  const horizonStartMs = safeInteger(wind.horizonStartMs, 'windField.horizonStartMs');
  const horizonEndMs = safeInteger(wind.horizonEndMs, 'windField.horizonEndMs');
  if (horizonEndMs <= horizonStartMs) throw new RunManifestError('windField horizon is inverted');
  if (wind.frameCount !== 25 || !Array.isArray(wind.frameHashes) || wind.frameHashes.length !== 25 || wind.frameHashes.some((hash) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw new RunManifestError('windField requires exactly 25 valid frame hashes');
  const solvedSeriesHash = text(wind.solvedSeriesHash, 'windField.solvedSeriesHash');
  if (!/^[a-f0-9]{64}$/.test(solvedSeriesHash)) throw new RunManifestError('windField.solvedSeriesHash is malformed');
  const parseHashes = (name: string): string[] | undefined => { const value = wind[name]; if (value === undefined) return undefined; if (!Array.isArray(value) || value.some((hash) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw new RunManifestError(`windField.${name} is malformed`); return [...value] as string[]; };
  const convergence = plainRecord(wind.convergence, 'windField.convergence');
  exactKeys(convergence, ['maxIterations', 'maxResidual', 'allConverged'], 'windField.convergence');
  const maxIterations = safeInteger(convergence.maxIterations, 'windField.convergence.maxIterations');
  const maxResidual = finite(convergence.maxResidual, 'windField.convergence.maxResidual');
  if (maxIterations <= 0 || maxResidual < 0 || convergence.allConverged !== true) throw new RunManifestError('windField convergence is invalid');
  const result: NonNullable<RunManifest['windField']> = { methodVersion, selectedWindMode: 'terrain-solved-10m', horizonStartMs, horizonEndMs, frameCount: 25, frameHashes: [...wind.frameHashes] as string[], solvedSeriesHash, convergence: { maxIterations, maxResidual, allConverged: true }, disclosure: text(wind.disclosure, 'windField.disclosure') };
  const rawHashes = parseHashes('rawHashes'); const normalizedHashes = parseHashes('normalizedHashes'); if (rawHashes) result.rawHashes = rawHashes; if (normalizedHashes) result.normalizedHashes = normalizedHashes;
  if (wind.mapping !== undefined) result.mapping = text(wind.mapping, 'windField.mapping');
  if (wind.equations !== undefined) { if (!Array.isArray(wind.equations) || wind.equations.some((value) => typeof value !== 'string')) throw new RunManifestError('windField.equations is malformed'); result.equations = [...wind.equations] as string[]; }
  if (wind.sourceCellIdentities !== undefined) { if (!Array.isArray(wind.sourceCellIdentities) || wind.sourceCellIdentities.some((value) => typeof value !== 'string' || value.length === 0)) throw new RunManifestError('windField.sourceCellIdentities is malformed'); result.sourceCellIdentities = [...wind.sourceCellIdentities] as string[]; }
  if (wind.sourceMetadata !== undefined) result.sourceMetadata = plainRecord(wind.sourceMetadata, 'windField.sourceMetadata');
  if (wind.constants !== undefined) result.constants = plainRecord(wind.constants, 'windField.constants') as NonNullable<typeof result.constants>;
  if (wind.mesh !== undefined) result.mesh = plainRecord(wind.mesh, 'windField.mesh');
  if (wind.boundaries !== undefined) result.boundaries = plainRecord(wind.boundaries, 'windField.boundaries') as NonNullable<typeof result.boundaries>;
  if (wind.weights !== undefined) result.weights = plainRecord(wind.weights, 'windField.weights') as NonNullable<typeof result.weights>;
  if (wind.benchmark !== undefined) result.benchmark = wind.benchmark as NonNullable<typeof result.benchmark>;
  return result;
}

function parseDraft(source: Record<string, unknown>): RunManifestDraft {
  if (!['live', 'offline-fallback', 'imported-replay'].includes(String(source.inputProfile))) throw new RunManifestError('inputProfile is unsupported');
  if (source.selectedProfileId !== null && (typeof source.selectedProfileId !== 'string' || source.selectedProfileId.length === 0)) throw new RunManifestError('selectedProfileId is malformed');
  if (!['none', 'operator-captured-profile', 'imported-bundle'].includes(String(source.fallbackDecision))) throw new RunManifestError('fallbackDecision is unsupported');
  if (source.inputProfile === 'live' && (source.selectedProfileId !== null || source.fallbackDecision !== 'none')) throw new RunManifestError('live profile fallback relationship is contradictory');
  if (source.inputProfile === 'offline-fallback' && (source.selectedProfileId === null || source.fallbackDecision !== 'operator-captured-profile')) throw new RunManifestError('offline fallback relationship is contradictory');
  const engine = plainRecord(source.engine, 'engine');
  exactKeys(engine, ['name', 'version', 'modelVersion'], 'engine');
  if (engine.name !== ENGINE_IDENTITY.name || engine.version !== ENGINE_IDENTITY.version || engine.modelVersion !== ENGINE_IDENTITY.modelVersion) throw new RunManifestError('engine/model version is unsupported');
  const configuration = parseCompleteProfileConfiguration(source.configuration);
  const cells = configuration.rows * configuration.cols;
  const capturedAtMs = safeInteger(source.capturedAtMs, 'capturedAtMs');
  const createdMs = safeInteger(source.createdMs, 'createdMs');
  if (capturedAtMs < 0 || createdMs < capturedAtMs) throw new RunManifestError('created/capture time order is invalid');
  const providerSource = plainRecord(source.providers, 'providers');
  for (const role of REQUIRED_PROVIDER_ROLES) if (!(role in providerSource)) throw new RunManifestError(`required provider ${role} is missing`);
  const providers = Object.fromEntries(Object.entries(providerSource).map(([key, value]) => [key, parseProvider(value, key)]));
  for (const [role, provider] of Object.entries(providers)) {
    if (provider.retrievedAtMs > capturedAtMs) throw new RunManifestError(`providers.${role} retrieval follows capture`);
    if ((role === 'elevation' || role === 'fuel' || role === 'evt') && provider.coverage.totalCells !== cells) throw new RunManifestError(`providers.${role} coverage total does not match grid geometry`);
    if (role === 'moisture' && provider.coverage.totalCells > cells) throw new RunManifestError('providers.moisture coverage exceeds the fuel lattice');
    if (role !== 'fuel' && provider.normalization.decision !== 'none') throw new RunManifestError(`providers.${role} declares an impossible normalization`);
  }
  const inputSource = plainRecord(source.inputs, 'inputs');
  const hasWindProvider = 'windField' in providerSource;
  const hasWindInput = 'windField' in inputSource;
  if (hasWindProvider !== hasWindInput) throw new RunManifestError('wind input/provider declarations must have exact parity');
  exactKeys(inputSource, hasWindInput ? [...REQUIRED_PROVIDER_ROLES, 'windField'] : REQUIRED_PROVIDER_ROLES, 'inputs');
  const inputs = {} as Record<RequiredProviderRole, RunInputIdentity> & { windField?: RunInputIdentity };
  for (const role of REQUIRED_PROVIDER_ROLES) {
    const input = plainRecord(inputSource[role], `inputs.${role}`);
    exactKeys(input, ['id', 'mode', 'validTimesMs'], `inputs.${role}`);
    if (!['live', 'captured', 'manual'].includes(String(input.mode))) throw new RunManifestError(`inputs.${role}.mode is unsupported`);
    inputs[role] = { id: text(input.id, `inputs.${role}.id`), mode: input.mode as RunInputIdentity['mode'], validTimesMs: times(input.validTimesMs, `inputs.${role}.validTimesMs`) };
    if (inputs[role].id !== providers[role].providerId || !sameValues(inputs[role].validTimesMs, providers[role].validTimesMs)) throw new RunManifestError(`inputs.${role} does not match provider identity and valid times`);
  }
  if (hasWindInput) {
    const input = plainRecord(inputSource.windField, 'inputs.windField');
    exactKeys(input, ['id', 'mode', 'validTimesMs'], 'inputs.windField');
    if (input.id !== providers.windField.providerId || input.mode !== 'captured' || !Array.isArray(input.validTimesMs)) throw new RunManifestError('inputs.windField identity is malformed');
    inputs.windField = { id: text(input.id, 'inputs.windField.id'), mode: 'captured', validTimesMs: times(input.validTimesMs, 'inputs.windField.validTimesMs') };
    if (!sameValues(inputs.windField.validTimesMs, providers.windField.validTimesMs) || inputs.windField.validTimesMs.length !== 25) throw new RunManifestError('inputs.windField valid times do not match provider');
  }
  const weather = plainRecord(source.weatherTimeline, 'weatherTimeline');
  exactKeys(weather, ['currentTimeMs', 'validTimesMs'], 'weatherTimeline');
  const currentTimeMs = weather.currentTimeMs === null ? null : safeInteger(weather.currentTimeMs, 'weatherTimeline.currentTimeMs');
  const weatherTimes = times(weather.validTimesMs, 'weatherTimeline.validTimesMs');
  if (providers.weather.providerId === 'open-meteo-forecast') {
    if (currentTimeMs === null || !providers.weather.validTimesMs.includes(currentTimeMs) || weatherTimes.length === 0 || weatherTimes.some((time) => !providers.weather.validTimesMs.includes(time))) throw new RunManifestError('weather timeline does not match live weather provenance');
  } else if (currentTimeMs !== null || weatherTimes.length !== 0 || providers.weather.validTimesMs.length !== 0) throw new RunManifestError('constant weather cannot declare a forecast timeline');
  const freshness = plainRecord(source.freshnessPolicy, 'freshnessPolicy');
  exactKeys(freshness, ['currentAgeExemptOnReplay', 'sources'], 'freshnessPolicy');
  if (freshness.currentAgeExemptOnReplay !== true) throw new RunManifestError('freshness policy is incompatible with historical replay');
  const rawFreshnessSources = plainRecord(freshness.sources, 'freshnessPolicy.sources');
  exactKeys(rawFreshnessSources, Object.keys(providers), 'freshnessPolicy.sources');
  const freshnessSources: Record<string, CaptureFreshnessAssertion> = {};
  for (const [role, provider] of Object.entries(providers)) {
    const assertion = plainRecord(rawFreshnessSources[role], `freshnessPolicy.sources.${role}`);
    exactKeys(assertion, ['providerId', 'basis', 'validTimeMs', 'maxAgeMs'], `freshnessPolicy.sources.${role}`);
    if (assertion.providerId !== provider.providerId) throw new RunManifestError(`freshnessPolicy.sources.${role}.providerId does not match provider`);
    if (assertion.basis !== 'none' && assertion.basis !== 'valid-time') throw new RunManifestError(`freshnessPolicy.sources.${role}.basis is unsupported`);
    if (assertion.basis === 'none') {
      if (assertion.validTimeMs !== null || assertion.maxAgeMs !== null || provider.validTimesMs.length !== 0) throw new RunManifestError(`freshnessPolicy.sources.${role} none assertion is contradictory`);
      freshnessSources[role] = { providerId: provider.providerId, basis: 'none', validTimeMs: null, maxAgeMs: null };
    } else {
      const validTimeMs = safeInteger(assertion.validTimeMs, `freshnessPolicy.sources.${role}.validTimeMs`);
      const maxAgeMs = safeInteger(assertion.maxAgeMs, `freshnessPolicy.sources.${role}.maxAgeMs`);
      if (maxAgeMs <= 0 || !provider.validTimesMs.includes(validTimeMs)) throw new RunManifestError(`freshnessPolicy.sources.${role} is not tied to a provider valid instant`);
      const age = capturedAtMs - validTimeMs;
      if (age < 0 || age > maxAgeMs) throw new RunManifestError(`freshnessPolicy.sources.${role} was stale or future-dated at capture`);
      freshnessSources[role] = { providerId: provider.providerId, basis: 'valid-time', validTimeMs, maxAgeMs };
    }
  }
  if (!Array.isArray(source.bundleArtifacts)) throw new RunManifestError('bundleArtifacts must be an array');
  const bundleArtifacts = source.bundleArtifacts.map(parseArtifact);
  const paths = new Set<string>();
  for (const artifact of bundleArtifacts) {
    if (paths.has(artifact.path)) throw new RunManifestError(`duplicate artifact path ${artifact.path}`);
    paths.add(artifact.path);
    const provider = providers[artifact.sourceRelationship.sourceRole];
    if (!provider || provider.providerId !== artifact.sourceRelationship.providerId) throw new RunManifestError(`artifact ${artifact.path} has an invalid provider relationship`);
  }
  const normalized = bundleArtifacts.filter((artifact) => artifact.role === 'normalized');
  if (normalized.length !== NORMALIZED_ARTIFACT_NAMES.length) throw new RunManifestError('normalized artifact required set is incomplete or contains extras');
  const rawArtifacts = bundleArtifacts.filter((artifact) => artifact.role === 'raw');
  const parsedWind = source.windField === undefined ? undefined : parseWindField(source.windField);
  const solvedWindArtifacts = rawArtifacts.filter((artifact) => artifact.sourceRelationship.sourceRole === 'windField' && artifact.name === 'solved-series');
  const hasSolvedWindArtifact = solvedWindArtifacts.length === 1;
  if (hasWindInput !== hasSolvedWindArtifact) throw new RunManifestError('wind input/provider/raw solved artifact declarations must have exact parity');
  if (hasSolvedWindArtifact) {
    const solved = solvedWindArtifacts[0];
    if (solved.path !== 'raw/windField/01-solved-series.bin' || solved.sourceUrl !== null || solved.sourceRelationship.derivedFromPaths.length !== 0 || parsedWind === undefined || solved.sha256 !== parsedWind.solvedSeriesHash) throw new RunManifestError('wind solved artifact relationship/hash does not match manifest');
    if (!parsedWind.rawHashes || !parsedWind.rawHashes.includes(solved.sha256)) throw new RunManifestError('wind raw hash disclosure does not match solved artifact');
  }
  if (hasWindInput !== (source.windField !== undefined)) throw new RunManifestError('wind input/provider/raw solved declarations must include manifest windField together');
  for (const [role, provider] of Object.entries(providers)) {
    const ownedRaw = rawArtifacts.filter((artifact) => artifact.sourceRelationship.sourceRole === role && artifact.sourceRelationship.providerId === provider.providerId);
    if (ownedRaw.length === 0) throw new RunManifestError(`provider ${role} has no raw audit artifact`);
    ownedRaw.forEach((artifact, index) => {
      const expectedPath = `raw/${role}/${String(index + 1).padStart(2, '0')}-${safeRoleName(artifact.name)}.bin`;
      if (artifact.path !== expectedPath || artifact.sourceRelationship.derivedFromPaths.length !== 0) throw new RunManifestError(`raw artifact ${artifact.path} violates canonical role/path semantics`);
    });
    const urls = [...new Set(ownedRaw.map((artifact) => artifact.sourceUrl).filter((url): url is string => url !== null))];
    if (!sameValues(provider.source.urls, urls)) throw new RunManifestError(`provider ${role} source URLs do not match its raw artifacts`);
  }
  for (const name of NORMALIZED_ARTIFACT_NAMES) {
    const matches = normalized.filter((artifact) => artifact.name === name);
    if (matches.length !== 1) throw new RunManifestError(`normalized artifact ${name} is missing or duplicated`);
    const artifact = matches[0];
    const role = NORMALIZED_ROLE[name];
    const provider = providers[role];
    const ownedPaths = rawArtifacts.filter((raw) => raw.sourceRelationship.sourceRole === role && raw.sourceRelationship.providerId === provider.providerId).map((raw) => raw.path);
    if (artifact.path !== NORMALIZED_PATH[name] || artifact.contentType !== NORMALIZED_CONTENT_TYPE[name] || artifact.sourceUrl !== null
      || artifact.sourceRelationship.sourceRole !== role || artifact.sourceRelationship.providerId !== provider.providerId || !sameValues(artifact.sourceRelationship.derivedFromPaths, ownedPaths)) {
      throw new RunManifestError(`normalized artifact ${name} violates canonical path, role, or derivation semantics`);
    }
  }
  const normalizedSource = plainRecord(source.artifacts, 'artifacts');
  exactKeys(normalizedSource, NORMALIZED_ARTIFACT_NAMES, 'artifacts');
  const normalizedArtifacts = {} as Record<NormalizedArtifactName, { sha256: string; byteLength: number }>;
  for (const name of NORMALIZED_ARTIFACT_NAMES) {
    const identity = plainRecord(normalizedSource[name], `artifacts.${name}`);
    exactKeys(identity, ['sha256', 'byteLength'], `artifacts.${name}`);
    const hash = text(identity.sha256, `artifacts.${name}.sha256`);
    const byteLength = safeInteger(identity.byteLength, `artifacts.${name}.byteLength`);
    const bundleIdentity = normalized.find((artifact) => artifact.name === name)!;
    if (!/^[a-f0-9]{64}$/.test(hash) || byteLength <= 0 || bundleIdentity.sha256 !== hash || bundleIdentity.byteLength !== byteLength) throw new RunManifestError(`artifacts.${name} does not match its normalized bundle entry`);
    normalizedArtifacts[name] = { sha256: hash, byteLength };
  }
  return {
    schemaVersion: RUN_MANIFEST_SCHEMA_VERSION,
    generationId: safeInteger(source.generationId, 'generationId'),
    createdMs,
    capturedAtMs,
    inputProfile: source.inputProfile as RunManifest['inputProfile'],
    selectedProfileId: source.selectedProfileId as string | null,
    sourcePolicy: text(source.sourcePolicy, 'sourcePolicy'),
    fallbackDecision: source.fallbackDecision as RunManifest['fallbackDecision'],
    engine: ENGINE_IDENTITY,
    configuration,
    providers,
    inputs,
    weatherTimeline: { currentTimeMs, validTimesMs: weatherTimes },
    freshnessPolicy: { currentAgeExemptOnReplay: true, sources: freshnessSources },
    artifacts: normalizedArtifacts,
    bundleArtifacts,
    ...(parsedWind === undefined ? {} : { windField: parsedWind }),
  };
}

export function parseRunManifest(value: unknown): RunManifest {
  const source = plainRecord(value, 'manifest');
  exactKeys(source, ['schemaVersion', 'id', 'generationId', 'createdMs', 'capturedAtMs', 'inputProfile', 'selectedProfileId', 'sourcePolicy', 'fallbackDecision', 'engine', 'configuration', 'providers', 'inputs', 'weatherTimeline', 'freshnessPolicy', 'artifacts', 'bundleArtifacts', ...(source.windField === undefined ? [] : ['windField'])], 'manifest');
  if (source.schemaVersion !== RUN_MANIFEST_SCHEMA_VERSION) throw new RunManifestError('schema version is unsupported');
  const id = text(source.id, 'id');
  if (!/^rm1-[a-f0-9]{24}$/.test(id)) throw new RunManifestError('id is malformed');
  return deepFreeze({ ...parseDraft(source), id });
}

function normalizeJson(value: unknown, label = 'value'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RunManifestError(`${label} contains a non-finite number`);
    return value;
  }
  if (Array.isArray(value)) return value.map((entry, index) => normalizeJson(entry, `${label}[${index}]`));
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, normalizeJson(record[key], `${label}.${key}`)]));
  }
  throw new RunManifestError(`${label} contains a non-JSON value`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeJson(value));
}

export async function finalizeRunManifest(draft: RunManifestDraft): Promise<RunManifest> {
  const parsed = parseDraft(plainRecord(draft, 'manifest draft'));
  const digest = await sha256(new TextEncoder().encode(canonicalJson(parsed)).buffer as ArrayBuffer);
  return deepFreeze({ ...parsed, id: `rm1-${digest.slice(0, 24)}` });
}

export function canonicalRunManifest(manifest: RunManifest): Uint8Array {
  return new TextEncoder().encode(canonicalJson(parseRunManifest(manifest)));
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
