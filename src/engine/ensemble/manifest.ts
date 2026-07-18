import { canonicalJson, canonicalRunManifest, deepFreeze, type RunManifest } from '../data/runManifest';
import { sha256 } from '../data/moistureStorage';
import { ENSEMBLE_SEED_RULE_ID, ENSEMBLE_SEED_STREAM_ID } from './seedSchedule';
import type { EnsembleAggregate, EnsembleScenario } from './types';

export const ENSEMBLE_MANIFEST_SCHEMA_VERSION = 1 as const;

export interface EnsembleAggregateBufferIdentity {
  readonly sha256: string;
  readonly byteLength: number;
}

export interface EnsembleManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdMs: number;
  /** Binds this ensemble run to the exact generation it was computed against. */
  readonly runManifestId: string;
  readonly runManifestSha256: string;
  readonly grid: { readonly rows: number; readonly cols: number };
  readonly scenario: EnsembleScenario;
  readonly memberCount: number;
  /** Explicit resolved seed list — replay uses these verbatim, so a future derivation-rule change never breaks an existing manifest. */
  readonly memberSeeds: readonly number[];
  readonly seedDerivation: { readonly ruleId: string; readonly streamId: number };
  readonly supportThreshold: number;
  readonly aggregates: {
    readonly probability: EnsembleAggregateBufferIdentity;
    readonly arrivalP10: EnsembleAggregateBufferIdentity;
    readonly arrivalP50: EnsembleAggregateBufferIdentity;
    readonly arrivalP90: EnsembleAggregateBufferIdentity;
  };
}

export type EnsembleManifestDraft = Omit<EnsembleManifest, 'id'>;

export class EnsembleManifestError extends Error {
  constructor(detail: string) {
    super(`ENSEMBLE MANIFEST INVALID: ${detail}`);
    this.name = 'EnsembleManifestError';
  }
}

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new EnsembleManifestError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new EnsembleManifestError(`${label} must be finite`);
  return value;
}

function safeInteger(value: unknown, label: string): number {
  const parsed = finite(value, label);
  if (!Number.isSafeInteger(parsed)) throw new EnsembleManifestError(`${label} must be a safe integer`);
  return parsed;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = safeInteger(value, label);
  if (parsed < 0) throw new EnsembleManifestError(`${label} must not be negative`);
  return parsed;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new EnsembleManifestError(`${label} must be a non-empty string`);
  return value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new EnsembleManifestError(`${label} has unsupported or missing fields`);
  }
}

function integerArray(value: unknown, label: string): number[] {
  if (!Array.isArray(value)) throw new EnsembleManifestError(`${label} must be an array`);
  return value.map((entry, index) => safeInteger(entry, `${label}[${index}]`));
}

function bufferIdentity(value: unknown, label: string): EnsembleAggregateBufferIdentity {
  const source = plainRecord(value, label);
  exactKeys(source, ['sha256', 'byteLength'], label);
  const sha = text(source.sha256, `${label}.sha256`);
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new EnsembleManifestError(`${label}.sha256 must be a 64-hex-char SHA-256 digest`);
  return { sha256: sha, byteLength: nonNegativeInteger(source.byteLength, `${label}.byteLength`) };
}

function parseScenario(value: unknown): EnsembleScenario {
  const source = plainRecord(value, 'scenario');
  exactKeys(source, ['ignitionCells', 'horizonMinutes', 'horizonTicks'], 'scenario');
  const ignitionCells = integerArray(source.ignitionCells, 'scenario.ignitionCells');
  if (ignitionCells.some((cell) => cell < 0)) throw new EnsembleManifestError('scenario.ignitionCells must not contain negative indices');
  for (let i = 1; i < ignitionCells.length; i++) {
    if (ignitionCells[i]! <= ignitionCells[i - 1]!) throw new EnsembleManifestError('scenario.ignitionCells must be sorted ascending and deduped');
  }
  const horizonMinutes = finite(source.horizonMinutes, 'scenario.horizonMinutes');
  if (horizonMinutes <= 0) throw new EnsembleManifestError('scenario.horizonMinutes must be positive');
  const horizonTicks = safeInteger(source.horizonTicks, 'scenario.horizonTicks');
  if (horizonTicks <= 0) throw new EnsembleManifestError('scenario.horizonTicks must be positive');
  return { ignitionCells, horizonMinutes, horizonTicks };
}

function parseDraft(source: Record<string, unknown>): EnsembleManifestDraft {
  exactKeys(source, [
    'schemaVersion', 'createdMs', 'runManifestId', 'runManifestSha256', 'grid', 'scenario',
    'memberCount', 'memberSeeds', 'seedDerivation', 'supportThreshold', 'aggregates',
  ], 'ensemble manifest');
  if (source.schemaVersion !== ENSEMBLE_MANIFEST_SCHEMA_VERSION) throw new EnsembleManifestError('schemaVersion must be 1');
  const createdMs = nonNegativeInteger(source.createdMs, 'createdMs');
  const runManifestId = text(source.runManifestId, 'runManifestId');
  const runManifestSha256 = text(source.runManifestSha256, 'runManifestSha256');
  if (!/^[a-f0-9]{64}$/.test(runManifestSha256)) throw new EnsembleManifestError('runManifestSha256 must be a 64-hex-char SHA-256 digest');
  const gridSource = plainRecord(source.grid, 'grid');
  exactKeys(gridSource, ['rows', 'cols'], 'grid');
  const grid = { rows: safeInteger(gridSource.rows, 'grid.rows'), cols: safeInteger(gridSource.cols, 'grid.cols') };
  if (grid.rows <= 0 || grid.cols <= 0) throw new EnsembleManifestError('grid.rows/cols must be positive');
  const scenario = parseScenario(source.scenario);
  const memberCount = safeInteger(source.memberCount, 'memberCount');
  if (memberCount <= 0) throw new EnsembleManifestError('memberCount must be positive');
  const memberSeeds = integerArray(source.memberSeeds, 'memberSeeds');
  if (memberSeeds.length !== memberCount) throw new EnsembleManifestError('memberSeeds length must equal memberCount');
  const seedDerivationSource = plainRecord(source.seedDerivation, 'seedDerivation');
  exactKeys(seedDerivationSource, ['ruleId', 'streamId'], 'seedDerivation');
  const seedDerivation = { ruleId: text(seedDerivationSource.ruleId, 'seedDerivation.ruleId'), streamId: safeInteger(seedDerivationSource.streamId, 'seedDerivation.streamId') };
  const supportThreshold = nonNegativeInteger(source.supportThreshold, 'supportThreshold');
  const aggregatesSource = plainRecord(source.aggregates, 'aggregates');
  exactKeys(aggregatesSource, ['probability', 'arrivalP10', 'arrivalP50', 'arrivalP90'], 'aggregates');
  const aggregates = {
    probability: bufferIdentity(aggregatesSource.probability, 'aggregates.probability'),
    arrivalP10: bufferIdentity(aggregatesSource.arrivalP10, 'aggregates.arrivalP10'),
    arrivalP50: bufferIdentity(aggregatesSource.arrivalP50, 'aggregates.arrivalP50'),
    arrivalP90: bufferIdentity(aggregatesSource.arrivalP90, 'aggregates.arrivalP90'),
  };
  return { schemaVersion: 1, createdMs, runManifestId, runManifestSha256, grid, scenario, memberCount, memberSeeds, seedDerivation, supportThreshold, aggregates };
}

export function parseEnsembleManifest(value: unknown): EnsembleManifest {
  const source = plainRecord(value, 'ensemble manifest');
  const id = text(source.id, 'id');
  if (!/^em1-[a-f0-9]{24}$/.test(id)) throw new EnsembleManifestError('id is malformed');
  const { id: _omit, ...rest } = source;
  return deepFreeze({ ...parseDraft(rest), id });
}

export function canonicalEnsembleManifest(manifest: EnsembleManifest): Uint8Array {
  return new TextEncoder().encode(canonicalJson(parseEnsembleManifest(manifest)));
}

export async function finalizeEnsembleManifest(draft: EnsembleManifestDraft): Promise<EnsembleManifest> {
  const parsed = parseDraft(plainRecord(draft, 'ensemble manifest draft'));
  const digest = await sha256(new TextEncoder().encode(canonicalJson(parsed)).buffer as ArrayBuffer);
  return deepFreeze({ ...parsed, id: `em1-${digest.slice(0, 24)}` });
}

/** SHA-256 over the exact bytes a run bundle would export for this manifest — the binding an ensemble replay verifies against. */
export async function runManifestSha256(manifest: RunManifest): Promise<string> {
  const bytes = canonicalRunManifest(manifest);
  return sha256(bytes.slice().buffer as ArrayBuffer);
}

export async function hashTypedArray(view: ArrayBufferView): Promise<EnsembleAggregateBufferIdentity> {
  const bytes = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  return { sha256: await sha256(bytes), byteLength: bytes.byteLength };
}

export async function buildEnsembleManifest(options: {
  readonly runManifest: RunManifest;
  readonly grid: { readonly rows: number; readonly cols: number };
  readonly scenario: EnsembleScenario;
  readonly memberSeeds: readonly number[];
  readonly aggregate: EnsembleAggregate;
  readonly createdMs?: number;
}): Promise<EnsembleManifest> {
  const [probability, arrivalP10, arrivalP50, arrivalP90, runSha] = await Promise.all([
    hashTypedArray(options.aggregate.probabilityCounts),
    hashTypedArray(options.aggregate.arrivalP10Ticks),
    hashTypedArray(options.aggregate.arrivalP50Ticks),
    hashTypedArray(options.aggregate.arrivalP90Ticks),
    runManifestSha256(options.runManifest),
  ]);
  return finalizeEnsembleManifest({
    schemaVersion: 1,
    createdMs: options.createdMs ?? Date.now(),
    runManifestId: options.runManifest.id,
    runManifestSha256: runSha,
    grid: options.grid,
    scenario: options.scenario,
    memberCount: options.aggregate.memberCount,
    memberSeeds: [...options.memberSeeds],
    seedDerivation: { ruleId: ENSEMBLE_SEED_RULE_ID, streamId: ENSEMBLE_SEED_STREAM_ID },
    supportThreshold: options.aggregate.supportThreshold,
    aggregates: { probability, arrivalP10, arrivalP50, arrivalP90 },
  });
}

/** Rejects replay against a mismatched generation with a clear error, before any member runs. */
export async function assertEnsembleReplayGeneration(manifest: EnsembleManifest, currentRunManifest: RunManifest): Promise<void> {
  const currentSha = await runManifestSha256(currentRunManifest);
  if (currentSha !== manifest.runManifestSha256 || currentRunManifest.id !== manifest.runManifestId) {
    throw new EnsembleManifestError(
      `ensemble manifest ${manifest.id} was captured against run manifest ${manifest.runManifestId} (${manifest.runManifestSha256}); ` +
      `the current generation is ${currentRunManifest.id} (${currentSha}) — load the matching run bundle before replaying`,
    );
  }
}
