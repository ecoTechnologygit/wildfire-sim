import type { CompleteProfile, CompleteProfileInputId, CompleteProfilePayloads } from './completeProfile';
import type { WindFieldFrame, WindFieldSeries } from './windField';
import { WIND_FIELD_PROVIDER_ID } from './windFieldProvider';
import { canonicalRunManifest, GRID_NORMALIZED_ARTIFACT_NAMES, parseRunManifest, type NormalizedArtifactName, type RunManifest, type RunManifestDraft, finalizeRunManifest } from './runManifest';
import { sha256 } from './moistureStorage';
import { ownPreparedProviderResult, type PreparedProviderResult } from './providers';
import { decodeNormalizedWeather, type DecodedWeatherProfile } from './weatherProfile';
import { FBFM, FUEL_BY_CODE } from '../types';

export const RUN_BUNDLE_LIMITS = Object.freeze({
  archiveBytes: 64 * 1024 * 1024,
  entryBytes: 32 * 1024 * 1024,
  totalUncompressedBytes: 64 * 1024 * 1024,
  manifestBytes: 2 * 1024 * 1024,
  entries: 64,
});

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const UTF8_FLAG = 0x0800;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < CRC_TABLE.length; n++) {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  CRC_TABLE[n] = value >>> 0;
}

export class RunBundleError extends Error {
  constructor(detail: string) {
    super(`RUN BUNDLE INVALID: ${detail}`);
    this.name = 'RunBundleError';
  }
}

export interface StoredZipEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface InspectedZipEntry {
  readonly path: string;
  readonly crc32: number;
  readonly byteLength: number;
  readonly localOffset: number;
  readonly dataOffset: number;
  readonly dataEnd: number;
}

export interface VerifiedRunBundle {
  readonly manifest: RunManifest;
  readonly profile: CompleteProfile;
  readonly weather: DecodedWeatherProfile;
  /** Defensive copies keyed by every manifest artifact path. */
  readonly artifactBytes: Readonly<Record<string, ArrayBuffer>>;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safePath(path: string): boolean {
  return path.length > 0
    && path.length <= 240
    && !path.startsWith('/')
    && !path.startsWith('\\')
    && !/^[A-Za-z]:/.test(path)
    && !path.includes('\\')
    && path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    && /^[A-Za-z0-9._/-]+$/.test(path);
}

function writeUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

function writeUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

/** Deterministic ZIP Store encoder: fixed timestamps, UTF-8 names, no extras/comments. */
export function createStoredZip(entries: readonly StoredZipEntry[]): Uint8Array {
  if (entries.length === 0 || entries.length > RUN_BUNDLE_LIMITS.entries) throw new RunBundleError('entry count exceeds the supported limit');
  const seen = new Set<string>();
  const prepared = entries.map((entry) => {
    if (!safePath(entry.path)) throw new RunBundleError(`unsafe entry path ${entry.path}`);
    if (seen.has(entry.path)) throw new RunBundleError(`duplicate entry ${entry.path}`);
    seen.add(entry.path);
    if (entry.bytes.byteLength > RUN_BUNDLE_LIMITS.entryBytes) throw new RunBundleError(`entry ${entry.path} exceeds the size limit`);
    return { ...entry, name: textEncoder.encode(entry.path), crc: crc32(entry.bytes) };
  });
  const localBytes = prepared.reduce((total, entry) => total + 30 + entry.name.byteLength + entry.bytes.byteLength, 0);
  const centralBytes = prepared.reduce((total, entry) => total + 46 + entry.name.byteLength, 0);
  const totalBytes = localBytes + centralBytes + 22;
  if (totalBytes > RUN_BUNDLE_LIMITS.archiveBytes) throw new RunBundleError('archive exceeds the size limit');
  const output = new Uint8Array(totalBytes);
  const view = new DataView(output.buffer);
  const localOffsets: number[] = [];
  let offset = 0;
  for (const entry of prepared) {
    localOffsets.push(offset);
    writeUint32(view, offset, LOCAL_SIGNATURE);
    writeUint16(view, offset + 4, 20);
    writeUint16(view, offset + 6, UTF8_FLAG);
    writeUint16(view, offset + 8, 0);
    writeUint16(view, offset + 10, 0);
    writeUint16(view, offset + 12, 0x0021);
    writeUint32(view, offset + 14, entry.crc);
    writeUint32(view, offset + 18, entry.bytes.byteLength);
    writeUint32(view, offset + 22, entry.bytes.byteLength);
    writeUint16(view, offset + 26, entry.name.byteLength);
    writeUint16(view, offset + 28, 0);
    output.set(entry.name, offset + 30);
    output.set(entry.bytes, offset + 30 + entry.name.byteLength);
    offset += 30 + entry.name.byteLength + entry.bytes.byteLength;
  }
  const centralOffset = offset;
  for (let index = 0; index < prepared.length; index++) {
    const entry = prepared[index];
    writeUint32(view, offset, CENTRAL_SIGNATURE);
    writeUint16(view, offset + 4, 20);
    writeUint16(view, offset + 6, 20);
    writeUint16(view, offset + 8, UTF8_FLAG);
    writeUint16(view, offset + 10, 0);
    writeUint16(view, offset + 12, 0);
    writeUint16(view, offset + 14, 0x0021);
    writeUint32(view, offset + 16, entry.crc);
    writeUint32(view, offset + 20, entry.bytes.byteLength);
    writeUint32(view, offset + 24, entry.bytes.byteLength);
    writeUint16(view, offset + 28, entry.name.byteLength);
    writeUint16(view, offset + 30, 0);
    writeUint16(view, offset + 32, 0);
    writeUint16(view, offset + 34, 0);
    writeUint16(view, offset + 36, 0);
    writeUint32(view, offset + 38, 0);
    writeUint32(view, offset + 42, localOffsets[index]);
    output.set(entry.name, offset + 46);
    offset += 46 + entry.name.byteLength;
  }
  writeUint32(view, offset, END_SIGNATURE);
  writeUint16(view, offset + 4, 0);
  writeUint16(view, offset + 6, 0);
  writeUint16(view, offset + 8, prepared.length);
  writeUint16(view, offset + 10, prepared.length);
  writeUint32(view, offset + 12, centralBytes);
  writeUint32(view, offset + 16, centralOffset);
  writeUint16(view, offset + 20, 0);
  return output;
}

function inspectStoredZip(archive: Uint8Array): InspectedZipEntry[] {
  if (archive.byteLength > RUN_BUNDLE_LIMITS.archiveBytes) throw new RunBundleError('archive exceeds the size limit');
  if (archive.byteLength < 22) throw new RunBundleError('ZIP end record is missing');
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const endOffset = archive.byteLength - 22;
  if (view.getUint32(endOffset, true) !== END_SIGNATURE || view.getUint16(endOffset + 20, true) !== 0) throw new RunBundleError('ZIP end record or comment is unsupported');
  const disk = view.getUint16(endOffset + 4, true);
  const centralDisk = view.getUint16(endOffset + 6, true);
  const diskEntries = view.getUint16(endOffset + 8, true);
  const entryCount = view.getUint16(endOffset + 10, true);
  const centralBytes = view.getUint32(endOffset + 12, true);
  const centralOffset = view.getUint32(endOffset + 16, true);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== entryCount) throw new RunBundleError('multi-disk ZIP is unsupported');
  if (entryCount === 0 || entryCount > RUN_BUNDLE_LIMITS.entries || entryCount === 0xffff || centralOffset === 0xffffffff || centralBytes === 0xffffffff) throw new RunBundleError('ZIP64 or entry count is unsupported');
  if (centralOffset + centralBytes !== endOffset) throw new RunBundleError('central directory bounds are invalid');
  const seen = new Set<string>();
  const entries: InspectedZipEntry[] = [];
  let totalBytes = 0;
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > endOffset || view.getUint32(offset, true) !== CENTRAL_SIGNATURE) throw new RunBundleError('central directory entry is malformed');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressed = view.getUint32(offset + 20, true);
    const uncompressed = view.getUint32(offset + 24, true);
    const nameBytes = view.getUint16(offset + 28, true);
    const extraBytes = view.getUint16(offset + 30, true);
    const commentBytes = view.getUint16(offset + 32, true);
    const startDisk = view.getUint16(offset + 34, true);
    const localOffset = view.getUint32(offset + 42, true);
    if (flags !== UTF8_FLAG || method !== 0) throw new RunBundleError(`entry ${index} uses unsupported flags or compression`);
    if (compressed !== uncompressed || uncompressed > RUN_BUNDLE_LIMITS.entryBytes) throw new RunBundleError(`entry ${index} exceeds the size limit or uses compressed data`);
    if (extraBytes !== 0 || commentBytes !== 0 || startDisk !== 0) throw new RunBundleError(`entry ${index} uses unsupported ZIP metadata`);
    if (nameBytes === 0 || offset + 46 + nameBytes > endOffset) throw new RunBundleError(`entry ${index} name is malformed`);
    let path: string;
    try { path = textDecoder.decode(archive.subarray(offset + 46, offset + 46 + nameBytes)); } catch { throw new RunBundleError(`entry ${index} name is not valid UTF-8`); }
    if (!safePath(path)) throw new RunBundleError(`unsafe entry path ${path}`);
    if (seen.has(path)) throw new RunBundleError(`duplicate entry ${path}`);
    seen.add(path);
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) throw new RunBundleError(`entry ${path} local header is malformed`);
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompressed = view.getUint32(localOffset + 18, true);
    const localUncompressed = view.getUint32(localOffset + 22, true);
    const localNameBytes = view.getUint16(localOffset + 26, true);
    const localExtraBytes = view.getUint16(localOffset + 28, true);
    if (localFlags !== flags || localMethod !== method || localCrc !== crc || localCompressed !== compressed || localUncompressed !== uncompressed || localNameBytes !== nameBytes || localExtraBytes !== 0) throw new RunBundleError(`entry ${path} local and central headers disagree`);
    let localPath: string;
    try { localPath = textDecoder.decode(archive.subarray(localOffset + 30, localOffset + 30 + localNameBytes)); } catch { throw new RunBundleError(`entry ${path} local name is not valid UTF-8`); }
    if (localPath !== path) throw new RunBundleError(`entry ${path} local name disagrees`);
    const dataOffset = localOffset + 30 + localNameBytes;
    const dataEnd = dataOffset + uncompressed;
    if (dataEnd > centralOffset) throw new RunBundleError(`entry ${path} data exceeds the local-file region`);
    totalBytes += uncompressed;
    if (totalBytes > RUN_BUNDLE_LIMITS.totalUncompressedBytes) throw new RunBundleError('total uncompressed size exceeds the limit');
    entries.push({ path, crc32: crc, byteLength: uncompressed, localOffset, dataOffset, dataEnd });
    offset += 46 + nameBytes;
  }
  if (offset !== endOffset) throw new RunBundleError('central directory contains trailing data');
  const localOrder = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  let nextOffset = 0;
  for (const entry of localOrder) {
    if (entry.localOffset !== nextOffset) throw new RunBundleError('local entry layout contains gaps or overlaps');
    nextOffset = entry.dataEnd;
  }
  if (nextOffset !== centralOffset) throw new RunBundleError('local entry layout does not end at the central directory');
  return entries;
}

async function assertManifestIdentity(manifest: RunManifest): Promise<void> {
  const { id: _id, ...draft } = manifest;
  const rebuilt = await finalizeRunManifest(draft as RunManifestDraft);
  if (rebuilt.id !== manifest.id) throw new RunBundleError('manifest identity does not match its canonical content');
}

export async function exportRunBundle(manifestValue: RunManifest, artifactBytes: Readonly<Record<string, ArrayBuffer>>): Promise<Uint8Array> {
  const manifest = parseRunManifest(manifestValue);
  await assertManifestIdentity(manifest);
  const expected = new Set(manifest.bundleArtifacts.map((artifact) => artifact.path));
  const supplied = Object.keys(artifactBytes);
  if (supplied.length !== expected.size || supplied.some((path) => !expected.has(path))) throw new RunBundleError('artifact byte set is incomplete or contains extras');
  const entries: StoredZipEntry[] = [{ path: 'manifest.json', bytes: canonicalRunManifest(manifest) }];
  for (const artifact of [...manifest.bundleArtifacts].sort((a, b) => a.path.localeCompare(b.path))) {
    const bytes = artifactBytes[artifact.path];
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== artifact.byteLength) throw new RunBundleError(`artifact ${artifact.path} length does not match manifest`);
    if (await sha256(bytes) !== artifact.sha256) throw new RunBundleError(`artifact ${artifact.path} hash does not match manifest`);
    entries.push({ path: artifact.path, bytes: new Uint8Array(bytes) });
  }
  return createStoredZip(entries);
}
interface EncodedWindSeries {
  readonly rows: number;
  readonly cols: number;
  readonly cellCount: number;
  readonly validTimesMs: readonly number[];
  readonly horizonStartMs: number;
  readonly horizonEndMs: number;
  readonly frameHashes: readonly string[];
  readonly frames: readonly { readonly validTimeMs: number; readonly eastMps: readonly number[]; readonly northMps: readonly number[]; readonly verticalMps: readonly number[]; readonly levels: number }[];
  readonly diagnostics: WindFieldSeries['diagnostics'];
  readonly provenance: Readonly<Record<string, unknown>>;
}
/** Canonical solved-frame identity: SHA-256 over east|north|vertical Float32 bytes, identical for manifest, encode, and decode. */
export async function windFrameHash(frame: WindFieldFrame): Promise<string> {
  const merged = new Uint8Array(frame.eastMps.byteLength + frame.northMps.byteLength + frame.verticalMps.byteLength);
  merged.set(new Uint8Array(frame.eastMps.buffer, frame.eastMps.byteOffset, frame.eastMps.byteLength), 0);
  merged.set(new Uint8Array(frame.northMps.buffer, frame.northMps.byteOffset, frame.northMps.byteLength), frame.eastMps.byteLength);
  merged.set(new Uint8Array(frame.verticalMps.buffer, frame.verticalMps.byteOffset, frame.verticalMps.byteLength), frame.eastMps.byteLength + frame.northMps.byteLength);
  return sha256(merged.buffer as ArrayBuffer);
}
/** Canonical export encoding: serializes horizon bounds and all 25 canonical frame hashes so decode succeeds and replay is exact. */
export async function encodeWindSeries(series: WindFieldSeries): Promise<ArrayBuffer> {
  const frameHashes = await Promise.all(series.frames.map((frame) => windFrameHash(frame)));
  const payload: EncodedWindSeries = {
    rows: series.rows,
    cols: series.cols,
    cellCount: series.cellCount,
    validTimesMs: [...series.validTimesMs],
    horizonStartMs: series.validTimesMs[0],
    horizonEndMs: series.validTimesMs[series.validTimesMs.length - 1],
    frameHashes,
    frames: series.frames.map((frame) => ({ validTimeMs: frame.validTimeMs, eastMps: [...frame.eastMps], northMps: [...frame.northMps], verticalMps: [...frame.verticalMps], levels: frame.levels })),
    diagnostics: series.diagnostics,
    provenance: series.provenance,
  };
  return textEncoder.encode(JSON.stringify(payload)).buffer as ArrayBuffer;
}
export async function decodeWindSeries(bytes: ArrayBuffer, expected?: NonNullable<RunManifest['windField']>, expectedSha256?: string): Promise<WindFieldSeries> {
  let parsedValue: unknown;
  try { parsedValue = JSON.parse(new TextDecoder().decode(bytes)); } catch (error) { throw new RunBundleError(`solved wind series is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) throw new RunBundleError('solved wind series payload is malformed');
  const parsed = parsedValue as EncodedWindSeries;
  if (!Number.isSafeInteger(parsed.rows) || !Number.isSafeInteger(parsed.cols) || !Number.isSafeInteger(parsed.cellCount) || parsed.rows < 1 || parsed.cols < 1 || parsed.cellCount !== parsed.rows * parsed.cols || parsed.cellCount > 2_000_000 || !Array.isArray(parsed.validTimesMs) || parsed.validTimesMs.length !== 25 || !Array.isArray(parsed.frames) || parsed.frames.length !== 25 || !Array.isArray(parsed.diagnostics) || parsed.diagnostics.length !== 25) throw new RunBundleError('solved wind series requires exactly 25 frames and diagnostics');
  if (expectedSha256 && await sha256(bytes) !== expectedSha256) throw new RunBundleError('solved wind artifact hash binding is invalid');
  if (!Number.isSafeInteger(parsed.horizonStartMs) || !Number.isSafeInteger(parsed.horizonEndMs) || parsed.horizonStartMs !== parsed.validTimesMs[0] || parsed.horizonEndMs !== parsed.validTimesMs.at(-1)) throw new RunBundleError('solved wind serialized horizon does not bind its valid times');
  if (!Array.isArray(parsed.frameHashes) || parsed.frameHashes.length !== 25 || parsed.frameHashes.some((hash) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw new RunBundleError('solved wind frame hash binding is invalid');
  if (expected && (parsed.horizonStartMs !== expected.horizonStartMs || parsed.horizonEndMs !== expected.horizonEndMs || expected.frameHashes.length !== 25)) throw new RunBundleError('solved wind horizon/frame-count binding is invalid');
  const times = parsed.validTimesMs.map((time, index) => { if (!Number.isSafeInteger(time) || (index > 0 && time <= parsed.validTimesMs[index - 1])) throw new RunBundleError('solved wind valid times are not strictly increasing'); return time; });
  const frames = parsed.frames.map((frame, index) => {
    if (!Number.isSafeInteger(frame.validTimeMs) || frame.validTimeMs !== times[index] || !Number.isSafeInteger(frame.levels) || frame.levels < 2 || !Array.isArray(frame.eastMps) || !Array.isArray(frame.northMps) || !Array.isArray(frame.verticalMps) || frame.eastMps.length !== parsed.cellCount || frame.northMps.length !== parsed.cellCount || frame.verticalMps.length !== parsed.cellCount * frame.levels) throw new RunBundleError(`solved wind frame ${index} geometry is malformed`);
    if ([...frame.eastMps, ...frame.northMps, ...frame.verticalMps].some((value) => typeof value !== 'number' || !Number.isFinite(value))) throw new RunBundleError(`solved wind frame ${index} contains non-finite values`);
    return Object.freeze({ validTimeMs: frame.validTimeMs, eastMps: new Float32Array(frame.eastMps), northMps: new Float32Array(frame.northMps), verticalMps: new Float32Array(frame.verticalMps), levels: frame.levels });
  });
  for (let index = 0; index < parsed.diagnostics.length; index++) {
    const diagnostic = parsed.diagnostics[index];
    if (!diagnostic || diagnostic.converged !== true || !Number.isFinite(diagnostic.residualLInf) || diagnostic.residualLInf < 0 || diagnostic.mesh.rows !== parsed.rows || diagnostic.mesh.cols !== parsed.cols || diagnostic.mesh.levels !== frames[index].levels || diagnostic.mesh.levelFractions.length !== frames[index].levels || diagnostic.mesh.levelFractions[0] !== 0 || diagnostic.mesh.levelFractions.at(-1) !== 1 || !Number.isFinite(diagnostic.mesh.topHeightM) || diagnostic.mesh.topHeightM <= 0 || !Number.isFinite(diagnostic.memoryBytes) || diagnostic.memoryBytes <= 0) throw new RunBundleError(`solved wind diagnostic ${index} is invalid`);
  }
  if (typeof parsed.provenance?.methodVersion !== 'string' || parsed.provenance.methodVersion.length === 0 || parsed.provenance.heightM !== 10 || typeof parsed.provenance.equation !== 'string' || typeof parsed.provenance.boundary !== 'string') throw new RunBundleError('solved wind provenance is incomplete');
  for (let index = 0; index < 25; index++) {
    const actual = await windFrameHash(frames[index]);
    if (parsed.frameHashes[index] !== actual) throw new RunBundleError('solved wind frame hash binding is invalid');
    if (expected && expected.frameHashes[index] !== actual) throw new RunBundleError('solved wind frame hash binding is invalid');
  }
  return Object.freeze({ rows: parsed.rows, cols: parsed.cols, cellCount: parsed.cellCount, validTimesMs: Object.freeze(times), frames: Object.freeze(frames), diagnostics: Object.freeze([...parsed.diagnostics]), provenance: Object.freeze({ ...parsed.provenance }) });
}
async function normalizedProfile(manifest: RunManifest, bytesByPath: Readonly<Record<string, ArrayBuffer>>): Promise<CompleteProfile> {
  const byName = Object.fromEntries(manifest.bundleArtifacts.filter((artifact) => artifact.role === 'normalized').map((artifact) => [artifact.name, artifact]));
  const payloads = {} as Record<NormalizedArtifactName, ArrayBuffer>;
  for (const name of GRID_NORMALIZED_ARTIFACT_NAMES) payloads[name] = bytesByPath[byName[name].path];
  payloads.weather = bytesByPath[byName.weather.path];
  const cells = manifest.configuration.rows * manifest.configuration.cols;
  const expectedBytes: Record<typeof GRID_NORMALIZED_ARTIFACT_NAMES[number], number> = {
    elevation: cells * Float32Array.BYTES_PER_ELEMENT,
    fuel: cells,
    moisture1h: cells * Float32Array.BYTES_PER_ELEMENT,
    moisture10h: cells * Float32Array.BYTES_PER_ELEMENT,
    moisture100h: cells * Float32Array.BYTES_PER_ELEMENT,
    evt: cells * Int16Array.BYTES_PER_ELEMENT,
  };
  for (const name of GRID_NORMALIZED_ARTIFACT_NAMES) if (payloads[name].byteLength !== expectedBytes[name]) throw new RunBundleError(`normalized artifact ${name} does not match manifest geometry`);
  const elevation = new Float32Array(payloads.elevation);
  if (elevation.some((value) => !Number.isFinite(value))) throw new RunBundleError('normalized elevation contains non-finite cells');
  const fuel = new Uint8Array(payloads.fuel);
  if (fuel.some((value) => FUEL_BY_CODE[value] === undefined)) throw new RunBundleError('normalized fuel contains an unsupported FBFM40 code');
  for (const name of ['moisture1h', 'moisture10h', 'moisture100h'] as const) {
    if (new Float32Array(payloads[name]).some((value) => !Number.isFinite(value) || value < 0 || value > 100)) throw new RunBundleError(`normalized ${name} contains out-of-domain cells`);
  }
  const fuelNormalization = manifest.providers.fuel.normalization;
  if (fuelNormalization.decision === 'unknown-to-barren') {
    let barrenCells = 0;
    for (const value of fuel) if (value === FBFM.NB9) barrenCells++;
    if (barrenCells < fuelNormalization.affectedCells) throw new RunBundleError('normalized fuel does not contain its declared unknown-to-barren replacements');
  }
  const inputId = (role: 'elevation' | 'fuel' | 'moisture' | 'evt' | 'weather'): CompleteProfileInputId => {
    const id = manifest.inputs[role].id;
    const allowed: readonly CompleteProfileInputId[] = [
      'usgs-3dep-bare-earth',
      'landfire-lf2024-fbfm40',
      'gridmet-nbm-nelson',
      'landfire-lf2024-evt',
      'manual-environment',
      'open-meteo-forecast',
      'captured-environment',
    ];
    if (!allowed.includes(id as CompleteProfileInputId)) throw new RunBundleError(`provider ${role} has an unsupported complete-profile identity`);
    return id as CompleteProfileInputId;
  };
  const artifacts = Object.fromEntries([...GRID_NORMALIZED_ARTIFACT_NAMES, 'weather' as const].map((name) => [name, { sha256: byName[name].sha256, byteLength: byName[name].byteLength }])) as CompleteProfile['manifest']['artifacts'];
  const providerResults = Object.fromEntries(Object.entries(manifest.providers).map(([role, provider]) => {
    const raw = manifest.bundleArtifacts.filter((artifact) => artifact.role === 'raw' && artifact.sourceRelationship.sourceRole === role);
    const result: PreparedProviderResult = {
      providerId: provider.providerId,
      providerVersion: provider.providerVersion,
      source: { name: provider.source.name, mode: provider.source.mode === 'live' || provider.source.mode === 'manual' || provider.source.mode === 'synthetic' ? provider.source.mode : 'replay', url: provider.source.urls.join(' · ') || undefined },
      requestedAtMs: provider.requestedAtMs,
      retrievedAtMs: provider.retrievedAtMs,
      validTimesMs: [...provider.validTimesMs],
      coverage: { ...provider.coverage },
      resolution: { ...provider.resolution },
      nodata: { ...provider.nodata },
      configurationIdentity: provider.configurationIdentity,
      normalization: { ...provider.normalization },
      ...(manifest.freshnessPolicy.sources[role].basis === 'valid-time' ? {
        captureFreshness: {
          validTimeMs: manifest.freshnessPolicy.sources[role].validTimeMs!,
          maxAgeMs: manifest.freshnessPolicy.sources[role].maxAgeMs!,
        },
      } : {}),
      rawArtifacts: raw.map((artifact) => ({
        role: artifact.name,
        contentType: artifact.contentType,
        sourceUrl: artifact.sourceUrl,
        bytes: bytesByPath[artifact.path],
      })),
    };
    return [role, ownPreparedProviderResult(result)];
  })) as CompleteProfile['providerResults'];
  const solvedWindArtifact = providerResults?.windField?.rawArtifacts.find((artifact) => artifact.role === 'solved-series');
  const solvedWindIdentity = manifest.bundleArtifacts.find((artifact) => artifact.role === 'raw' && artifact.sourceRelationship.sourceRole === 'windField' && artifact.name === 'solved-series');
  if ((manifest.windField !== undefined) !== (solvedWindArtifact !== undefined) || (manifest.windField !== undefined) !== (solvedWindIdentity !== undefined)) throw new RunBundleError('wind manifest/provider/raw solved artifact declarations are not in parity');
  const windField = solvedWindArtifact && manifest.windField ? await decodeWindSeries(solvedWindArtifact.bytes, manifest.windField, solvedWindIdentity!.sha256) : undefined;
  if (windField && manifest.providers.windField.providerId !== WIND_FIELD_PROVIDER_ID) throw new RunBundleError('wind provider identity does not bind the solved-field provider');
  return {
    manifest: {
      schemaVersion: 1,
      id: `cp1-${manifest.capturedAtMs}-${artifacts.elevation.sha256.slice(0, 16)}`,
      capturedAtMs: manifest.capturedAtMs,
      sourceProfile: 'live-capture',
      inputs: {
        elevation: { id: inputId('elevation'), mode: 'captured', validTimesMs: [...manifest.providers.elevation.validTimesMs] },
        fuel: { id: inputId('fuel'), mode: 'captured', validTimesMs: [...manifest.providers.fuel.validTimesMs] },
        moisture: { id: inputId('moisture'), mode: 'captured', validTimesMs: [...manifest.providers.moisture.validTimesMs] },
        evt: { id: inputId('evt'), mode: 'captured', validTimesMs: [...manifest.providers.evt.validTimesMs] },
        weather: { id: inputId('weather'), mode: 'captured', validTimesMs: [...manifest.providers.weather.validTimesMs] },
        ...(windField ? { windField: { id: WIND_FIELD_PROVIDER_ID, mode: 'captured' as const, validTimesMs: [...windField.validTimesMs] } } : {}),
      },
      configuration: manifest.configuration,
      artifacts: {
        ...artifacts,
        ...(windField ? { windField: { sha256: solvedWindIdentity!.sha256, byteLength: solvedWindIdentity!.byteLength } } : {}),
      },
    },
    ...(payloads as CompleteProfilePayloads),
    ...(windField ? { windField, windFieldArtifact: solvedWindArtifact!.bytes } : {}),
    providerResults,
  };
}

/** Central-directory-first validation; entry bodies are read only after the full layout is accepted. */
export async function importRunBundle(input: ArrayBuffer | Uint8Array): Promise<VerifiedRunBundle> {
  const archive = (input instanceof Uint8Array ? input : new Uint8Array(input)).slice();
  const entries = inspectStoredZip(archive);
  if (entries[0]?.path !== 'manifest.json') throw new RunBundleError('manifest.json must be the first entry');
  const manifestEntry = entries[0];
  if (manifestEntry.byteLength > RUN_BUNDLE_LIMITS.manifestBytes) throw new RunBundleError('manifest.json exceeds the size limit');
  const manifestBytes = archive.subarray(manifestEntry.dataOffset, manifestEntry.dataEnd);
  if (crc32(manifestBytes) !== manifestEntry.crc32) throw new RunBundleError('manifest.json CRC mismatch');
  let manifestJson: unknown;
  try { manifestJson = JSON.parse(textDecoder.decode(manifestBytes)); } catch (error) { throw new RunBundleError(`manifest.json is not valid canonical JSON: ${error instanceof Error ? error.message : String(error)}`); }
  const manifest = parseRunManifest(manifestJson);
  const canonicalManifest = canonicalRunManifest(manifest);
  if (canonicalManifest.byteLength !== manifestBytes.byteLength || canonicalManifest.some((byte, index) => byte !== manifestBytes[index])) throw new RunBundleError('manifest.json is not canonical');
  await assertManifestIdentity(manifest);
  const expectedPaths = ['manifest.json', ...manifest.bundleArtifacts.map((artifact) => artifact.path).sort((a, b) => a.localeCompare(b))];
  if (entries.length !== expectedPaths.length || entries.some((entry, index) => entry.path !== expectedPaths[index])) throw new RunBundleError('ZIP entries are missing, extra, or not in canonical order');
  const artifactByPath = Object.fromEntries(manifest.bundleArtifacts.map((artifact) => [artifact.path, artifact]));
  const bytesByPath: Record<string, ArrayBuffer> = {};
  for (const entry of entries.slice(1)) {
    const identity = artifactByPath[entry.path];
    if (!identity || entry.byteLength !== identity.byteLength) throw new RunBundleError(`artifact ${entry.path} length does not match manifest`);
    const bytes = archive.subarray(entry.dataOffset, entry.dataEnd);
    if (crc32(bytes) !== entry.crc32) throw new RunBundleError(`artifact ${entry.path} CRC mismatch`);
    const copy = bytes.slice().buffer as ArrayBuffer;
    if (await sha256(copy) !== identity.sha256) throw new RunBundleError(`artifact ${entry.path} SHA-256 mismatch`);
    bytesByPath[entry.path] = copy;
  }
  const profile = await normalizedProfile(manifest, bytesByPath);
  const weatherIdentity = manifest.bundleArtifacts.find((artifact) => artifact.role === 'normalized' && artifact.name === 'weather');
  if (!weatherIdentity) throw new RunBundleError('normalized weather artifact is missing');
  const weather = decodeNormalizedWeather(bytesByPath[weatherIdentity.path], manifest.configuration.bbox, manifest.configuration.environment, manifest.providers.weather.providerId);
  if (weather.currentTimeMs !== manifest.weatherTimeline.currentTimeMs || weather.validTimesMs.length !== manifest.weatherTimeline.validTimesMs.length
    || weather.validTimesMs.some((time, index) => time !== manifest.weatherTimeline.validTimesMs[index])) {
    throw new RunBundleError('normalized weather timeline does not match manifest provenance');
  }
  return { manifest, profile, weather, artifactBytes: Object.freeze(bytesByPath) };
}
