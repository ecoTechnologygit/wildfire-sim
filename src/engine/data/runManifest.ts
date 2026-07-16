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
export const NORMALIZED_ARTIFACT_NAMES = ['elevation', 'fuel', 'moisture1h', 'moisture10h', 'moisture100h', 'evt'] as const;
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
  readonly configurationIdentity: string;
}

export interface RunArtifactIdentity {
  readonly role: 'normalized' | 'raw';
  readonly name: string;
  readonly path: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly contentType: string;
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

export interface RunManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly generationId: number;
  readonly createdMs: number;
  readonly capturedAtMs: number;
  readonly inputProfile: 'live' | 'offline-fallback' | 'imported-replay';
  /** T8-compatible selected profile identity. */
  readonly selectedProfileId: string | null;
  readonly sourcePolicy: string;
  readonly fallbackDecision: 'none' | 'operator-captured-profile' | 'imported-bundle';
  readonly engine: typeof ENGINE_IDENTITY;
  readonly configuration: CompleteProfileConfiguration;
  readonly providers: Readonly<Record<string, RunProviderProvenance>>;
  /** T8-compatible selected input identities retained as part of the expanded schema. */
  readonly inputs: Readonly<Record<RequiredProviderRole, RunInputIdentity>>;
  readonly weatherTimeline: { readonly currentTimeMs: number | null; readonly validTimesMs: readonly number[] };
  readonly freshnessPolicy: {
    readonly enforcedAtCapture: true;
    readonly currentAgeExemptOnReplay: true;
    readonly limitsMs: Readonly<Record<string, number>>;
  };
  /** T8 normalized prepared-array identities. */
  readonly artifacts: Readonly<Record<NormalizedArtifactName, { readonly sha256: string; readonly byteLength: number }>>;
  /** Portable raw and normalized ZIP entry identities and source relationships. */
  readonly bundleArtifacts: readonly RunArtifactIdentity[];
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
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new RunManifestError(`${label} has unsupported or missing fields`);
  }
}

function times(value: unknown, label: string): number[] {
  if (!Array.isArray(value)) throw new RunManifestError(`${label} must be an array`);
  return value.map((item, index) => safeInteger(item, `${label}[${index}]`));
}

function safeArtifactPath(path: string): boolean {
  return path.length <= 240
    && !path.startsWith('/')
    && !path.startsWith('\\')
    && !/^[A-Za-z]:/.test(path)
    && !path.includes('\\')
    && path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    && /^[A-Za-z0-9._/-]+$/.test(path);
}

function parseProvider(value: unknown, key: string): RunProviderProvenance {
  const provider = plainRecord(value, `providers.${key}`);
  exactKeys(provider, ['role', 'providerId', 'providerVersion', 'source', 'requestedAtMs', 'retrievedAtMs', 'validTimesMs', 'coverage', 'resolution', 'nodata', 'configurationIdentity'], `providers.${key}`);
  const role = text(provider.role, `providers.${key}.role`);
  if (role !== key) throw new RunManifestError(`providers.${key}.role does not match its key`);
  const source = plainRecord(provider.source, `providers.${key}.source`);
  exactKeys(source, ['name', 'mode', 'urls'], `providers.${key}.source`);
  const modes = ['manual', 'synthetic', 'live', 'replay', 'planned', 'captured', 'imported-replay'];
  if (!modes.includes(String(source.mode))) throw new RunManifestError(`providers.${key}.source.mode is unsupported`);
  if (!Array.isArray(source.urls) || source.urls.some((url) => typeof url !== 'string' || url.length === 0)) throw new RunManifestError(`providers.${key}.source.urls is malformed`);
  const requestedAtMs = safeInteger(provider.requestedAtMs, `providers.${key}.requestedAtMs`);
  const retrievedAtMs = safeInteger(provider.retrievedAtMs, `providers.${key}.retrievedAtMs`);
  if (retrievedAtMs < requestedAtMs) throw new RunManifestError(`providers.${key} retrieval precedes its request`);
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
  if (count < 0) throw new RunManifestError(`providers.${key}.nodata.count is invalid`);
  return {
    role,
    providerId: text(provider.providerId, `providers.${key}.providerId`),
    providerVersion: text(provider.providerVersion, `providers.${key}.providerVersion`),
    source: { name: text(source.name, `providers.${key}.source.name`), mode: source.mode as RunProviderProvenance['source']['mode'], urls: [...source.urls] as string[] },
    requestedAtMs,
    retrievedAtMs,
    validTimesMs: times(provider.validTimesMs, `providers.${key}.validTimesMs`),
    coverage: { coveredCells, totalCells, percent },
    resolution: { x, y, unit: resolution.unit as RunProviderProvenance['resolution']['unit'] },
    nodata: { count, value: nodataValue },
    configurationIdentity: text(provider.configurationIdentity, `providers.${key}.configurationIdentity`),
  };
}

function parseArtifact(value: unknown, index: number): RunArtifactIdentity {
  const artifact = plainRecord(value, `artifacts[${index}]`);
  exactKeys(artifact, ['role', 'name', 'path', 'sha256', 'byteLength', 'contentType', 'sourceRelationship'], `artifacts[${index}]`);
  if (artifact.role !== 'normalized' && artifact.role !== 'raw') throw new RunManifestError(`artifacts[${index}].role is invalid`);
  const path = text(artifact.path, `artifacts[${index}].path`);
  if (!safeArtifactPath(path) || path === 'manifest.json') throw new RunManifestError(`artifacts[${index}].path is unsafe or reserved`);
  const hash = text(artifact.sha256, `artifacts[${index}].sha256`);
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new RunManifestError(`artifacts[${index}].sha256 is malformed`);
  const byteLength = safeInteger(artifact.byteLength, `artifacts[${index}].byteLength`);
  if (byteLength <= 0) throw new RunManifestError(`artifacts[${index}].byteLength must be positive`);
  const relationship = plainRecord(artifact.sourceRelationship, `artifacts[${index}].sourceRelationship`);
  exactKeys(relationship, ['providerId', 'sourceRole', 'derivedFromPaths'], `artifacts[${index}].sourceRelationship`);
  if (!Array.isArray(relationship.derivedFromPaths) || relationship.derivedFromPaths.some((item) => typeof item !== 'string')) throw new RunManifestError(`artifacts[${index}].sourceRelationship.derivedFromPaths is malformed`);
  return {
    role: artifact.role,
    name: text(artifact.name, `artifacts[${index}].name`),
    path,
    sha256: hash,
    byteLength,
    contentType: text(artifact.contentType, `artifacts[${index}].contentType`),
    sourceRelationship: {
      providerId: text(relationship.providerId, `artifacts[${index}].sourceRelationship.providerId`),
      sourceRole: text(relationship.sourceRole, `artifacts[${index}].sourceRelationship.sourceRole`),
      derivedFromPaths: [...relationship.derivedFromPaths] as string[],
    },
  };
}

function parseDraft(source: Record<string, unknown>): RunManifestDraft {
  if (!['live', 'offline-fallback', 'imported-replay'].includes(String(source.inputProfile))) throw new RunManifestError('inputProfile is unsupported');
  if (source.selectedProfileId !== null && typeof source.selectedProfileId !== 'string') throw new RunManifestError('selectedProfileId is malformed');
  if (!['none', 'operator-captured-profile', 'imported-bundle'].includes(String(source.fallbackDecision))) throw new RunManifestError('fallbackDecision is unsupported');
  const engine = plainRecord(source.engine, 'engine');
  exactKeys(engine, ['name', 'version', 'modelVersion'], 'engine');
  if (engine.name !== ENGINE_IDENTITY.name || engine.version !== ENGINE_IDENTITY.version || engine.modelVersion !== ENGINE_IDENTITY.modelVersion) throw new RunManifestError('engine/model version is unsupported');
  const providerSource = plainRecord(source.providers, 'providers');
  for (const role of REQUIRED_PROVIDER_ROLES) if (!(role in providerSource)) throw new RunManifestError(`required provider ${role} is missing`);
  const providers = Object.fromEntries(Object.entries(providerSource).map(([key, value]) => [key, parseProvider(value, key)]));
  const inputSource = plainRecord(source.inputs, 'inputs');
  exactKeys(inputSource, REQUIRED_PROVIDER_ROLES, 'inputs');
  const inputs = {} as Record<RequiredProviderRole, RunInputIdentity>;
  for (const role of REQUIRED_PROVIDER_ROLES) {
    const input = plainRecord(inputSource[role], `inputs.${role}`);
    exactKeys(input, ['id', 'mode', 'validTimesMs'], `inputs.${role}`);
    if (!['live', 'captured', 'manual'].includes(String(input.mode))) throw new RunManifestError(`inputs.${role}.mode is unsupported`);
    inputs[role] = {
      id: text(input.id, `inputs.${role}.id`),
      mode: input.mode as RunInputIdentity['mode'],
      validTimesMs: times(input.validTimesMs, `inputs.${role}.validTimesMs`),
    };
    if (inputs[role].id !== providers[role].providerId) throw new RunManifestError(`inputs.${role}.id does not match provider identity`);
  }
  const weather = plainRecord(source.weatherTimeline, 'weatherTimeline');
  exactKeys(weather, ['currentTimeMs', 'validTimesMs'], 'weatherTimeline');
  const currentTimeMs = weather.currentTimeMs === null ? null : safeInteger(weather.currentTimeMs, 'weatherTimeline.currentTimeMs');
  const weatherTimes = times(weather.validTimesMs, 'weatherTimeline.validTimesMs');
  const freshness = plainRecord(source.freshnessPolicy, 'freshnessPolicy');
  exactKeys(freshness, ['enforcedAtCapture', 'currentAgeExemptOnReplay', 'limitsMs'], 'freshnessPolicy');
  if (freshness.enforcedAtCapture !== true || freshness.currentAgeExemptOnReplay !== true) throw new RunManifestError('freshness policy is incompatible with historical replay');
  const rawLimits = plainRecord(freshness.limitsMs, 'freshnessPolicy.limitsMs');
  const limitsMs: Record<string, number> = {};
  for (const [key, value] of Object.entries(rawLimits)) {
    const limit = safeInteger(value, `freshnessPolicy.limitsMs.${key}`);
    if (limit <= 0) throw new RunManifestError(`freshnessPolicy.limitsMs.${key} must be positive`);
    limitsMs[key] = limit;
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
  for (const name of NORMALIZED_ARTIFACT_NAMES) {
    const matches = normalized.filter((artifact) => artifact.name === name && artifact.path === `normalized/${name}.bin`);
    if (matches.length !== 1) throw new RunManifestError(`normalized artifact ${name} is missing or duplicated`);
    if (matches[0].sourceRelationship.derivedFromPaths.length === 0) throw new RunManifestError(`normalized artifact ${name} has no raw source relationship`);
  }
  if (normalized.length !== NORMALIZED_ARTIFACT_NAMES.length) throw new RunManifestError('extra normalized artifacts are unsupported');
  const rawArtifacts = bundleArtifacts.filter((artifact) => artifact.role === 'raw');
  for (const [role, provider] of Object.entries(providers)) {
    if (!rawArtifacts.some((artifact) => artifact.sourceRelationship.sourceRole === role && artifact.sourceRelationship.providerId === provider.providerId)) throw new RunManifestError(`provider ${role} has no raw audit artifact`);
  }
  for (const artifact of normalized) {
    for (const sourcePath of artifact.sourceRelationship.derivedFromPaths) {
      if (!rawArtifacts.some((raw) => raw.path === sourcePath)) throw new RunManifestError(`artifact ${artifact.path} refers to missing raw source ${sourcePath}`);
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
    const bundleIdentity = normalized.find((artifact) => artifact.name === name);
    if (!/^[a-f0-9]{64}$/.test(hash) || byteLength <= 0 || bundleIdentity?.sha256 !== hash || bundleIdentity.byteLength !== byteLength) throw new RunManifestError(`artifacts.${name} does not match its normalized bundle entry`);
    normalizedArtifacts[name] = { sha256: hash, byteLength };
  }
  return {
    schemaVersion: RUN_MANIFEST_SCHEMA_VERSION,
    generationId: safeInteger(source.generationId, 'generationId'),
    createdMs: safeInteger(source.createdMs, 'createdMs'),
    capturedAtMs: safeInteger(source.capturedAtMs, 'capturedAtMs'),
    inputProfile: source.inputProfile as RunManifest['inputProfile'],
    selectedProfileId: source.selectedProfileId as string | null,
    sourcePolicy: text(source.sourcePolicy, 'sourcePolicy'),
    fallbackDecision: source.fallbackDecision as RunManifest['fallbackDecision'],
    engine: ENGINE_IDENTITY,
    configuration: parseCompleteProfileConfiguration(source.configuration),
    providers,
    inputs,
    weatherTimeline: { currentTimeMs, validTimesMs: weatherTimes },
    freshnessPolicy: { enforcedAtCapture: true, currentAgeExemptOnReplay: true, limitsMs },
    artifacts: normalizedArtifacts,
    bundleArtifacts,
  };
}

export function parseRunManifest(value: unknown): RunManifest {
  const source = plainRecord(value, 'manifest');
  exactKeys(source, ['schemaVersion', 'id', 'generationId', 'createdMs', 'capturedAtMs', 'inputProfile', 'selectedProfileId', 'sourcePolicy', 'fallbackDecision', 'engine', 'configuration', 'providers', 'inputs', 'weatherTimeline', 'freshnessPolicy', 'artifacts', 'bundleArtifacts'], 'manifest');
  if (source.schemaVersion !== RUN_MANIFEST_SCHEMA_VERSION) throw new RunManifestError('schema version is unsupported');
  const id = text(source.id, 'id');
  if (!/^rm1-[a-f0-9]{24}$/.test(id)) throw new RunManifestError('id is malformed');
  return deepFreeze({ ...parseDraft(source), id });
}

function normalizeJson(value: unknown, label = 'value'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RunManifestError(`${label} contains a non-finite number`);
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) return value.map((item, index) => normalizeJson(item, `${label}[${index}]`));
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new RunManifestError(`${label} contains an unsupported object`);
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] === undefined) throw new RunManifestError(`${label}.${key} is undefined`);
      output[key] = normalizeJson(source[key], `${label}.${key}`);
    }
    return output;
  }
  throw new RunManifestError(`${label} contains an unsupported value`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeJson(value));
}

export async function finalizeRunManifest(draft: RunManifestDraft): Promise<RunManifest> {
  const parsedDraft = parseDraft(plainRecord(draft, 'manifest draft'));
  const digest = await sha256(new TextEncoder().encode(canonicalJson(parsedDraft)).buffer as ArrayBuffer);
  return parseRunManifest({ ...parsedDraft, id: `rm1-${digest.slice(0, 24)}` });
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
