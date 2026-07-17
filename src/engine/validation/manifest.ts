import type { HistoricalReplayManifest, ReplayInputArtifact } from './types';

const SHA256 = /^[a-f0-9]{64}$/;
const HTTPS_URL = /^https:\/\//;

export class ManifestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestValidationError';
  }
}

function requireText(value: string, label: string): void {
  if (!value.trim()) throw new ManifestValidationError(`${label} is required`);
}

function requireTimestamp(value: string, label: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new ManifestValidationError(`${label} must be an ISO-8601 timestamp`);
  return ms;
}

function requireHash(value: string, label: string): void {
  if (!SHA256.test(value)) throw new ManifestValidationError(`${label} must be a lowercase SHA-256 hex digest`);
}

function requireHttps(value: string, label: string): void {
  if (!HTTPS_URL.test(value)) throw new ManifestValidationError(`${label} must be an HTTPS URL`);
}

function validateArtifact(artifact: ReplayInputArtifact, label: string): void {
  requireText(artifact.path, `${label}.path`);
  requireHash(artifact.sha256, `${label}.sha256`);
  requireHttps(artifact.sourceUrl, `${label}.sourceUrl`);
  if (artifact.archiveUrl !== undefined) requireHttps(artifact.archiveUrl, `${label}.archiveUrl`);
  requireText(artifact.sourceLicense, `${label}.sourceLicense`);
  requireTimestamp(artifact.acquiredAt, `${label}.acquiredAt`);
  requireText(artifact.transformation, `${label}.transformation`);
}

/**
 * Validates only immutable, recorded evidence. It deliberately never fetches a
 * URL: preparation must fail rather than turn a changed provider response into
 * validation truth.
 */
export function validateHistoricalReplayManifest(manifest: HistoricalReplayManifest): void {
  if (manifest.version !== 1) throw new ManifestValidationError('manifest.version must be 1');
  if (manifest.role !== 'training' && manifest.role !== 'held-out') throw new ManifestValidationError('manifest.role is invalid');
  requireText(manifest.incidentId, 'manifest.incidentId');
  requireText(manifest.incidentName, 'manifest.incidentName');
  if (manifest.vegetation !== 'Douglas-fir forest') throw new ManifestValidationError('manifest.vegetation must be Douglas-fir forest');
  if (manifest.region !== 'Northern California') throw new ManifestValidationError('manifest.region must be Northern California');

  const ignitionMs = requireTimestamp(manifest.ignitionTime, 'manifest.ignitionTime');
  const horizonMs = requireTimestamp(manifest.replayHorizon, 'manifest.replayHorizon');
  if (horizonMs <= ignitionMs) throw new ManifestValidationError('manifest.replayHorizon must follow ignitionTime');
  if (!Number.isFinite(manifest.tickMinutes) || manifest.tickMinutes <= 0) throw new ManifestValidationError('manifest.tickMinutes must be positive');
  if (!Number.isInteger(manifest.seed)) throw new ManifestValidationError('manifest.seed must be an integer');

  const { grid } = manifest;
  requireText(grid.crs, 'manifest.grid.crs');
  if (!Number.isInteger(grid.rows) || grid.rows < 1 || !Number.isInteger(grid.cols) || grid.cols < 1 || !Number.isFinite(grid.cellSizeM) || grid.cellSizeM <= 0) {
    throw new ManifestValidationError('manifest.grid must have positive integer dimensions and cellSizeM');
  }
  if (!Number.isFinite(grid.originX) || !Number.isFinite(grid.originY)) throw new ManifestValidationError('manifest.grid origin must be finite');
  const { bbox } = grid;
  if (!Number.isFinite(bbox.west) || !Number.isFinite(bbox.east) || !Number.isFinite(bbox.south) || !Number.isFinite(bbox.north) || bbox.east <= bbox.west || bbox.north <= bbox.south) {
    throw new ManifestValidationError('manifest.grid.bbox must be a finite WGS84 extent');
  }
  const { ignitionCell } = manifest;
  if (!Number.isInteger(ignitionCell.row) || !Number.isInteger(ignitionCell.col) || ignitionCell.row < 0 || ignitionCell.row >= grid.rows || ignitionCell.col < 0 || ignitionCell.col >= grid.cols) {
    throw new ManifestValidationError('manifest.ignitionCell must lie inside the grid');
  }

  validateArtifact(manifest.inputs.terrain, 'manifest.inputs.terrain');
  validateArtifact(manifest.inputs.fuel, 'manifest.inputs.fuel');
  validateArtifact(manifest.inputs.moisture, 'manifest.inputs.moisture');
  validateArtifact(manifest.inputs.weather, 'manifest.inputs.weather');

  requireText(manifest.provenance.source, 'manifest.provenance.source');
  requireHttps(manifest.provenance.sourceUrl, 'manifest.provenance.sourceUrl');
  requireHttps(manifest.provenance.datasetUrl, 'manifest.provenance.datasetUrl');
  requireText(manifest.provenance.license, 'manifest.provenance.license');
  requireHttps(manifest.provenance.licenseUrl, 'manifest.provenance.licenseUrl');
  requireTimestamp(manifest.provenance.acquiredAt, 'manifest.provenance.acquiredAt');

  if (manifest.observed.length < 2) throw new ManifestValidationError('manifest requires at least two observed progression timestamps');
  let previous = -Infinity;
  for (const [index, observation] of manifest.observed.entries()) {
    const timestamp = requireTimestamp(observation.timestamp, `manifest.observed[${index}].timestamp`);
    if (timestamp <= previous) throw new ManifestValidationError('manifest.observed timestamps must be strictly increasing');
    if (timestamp < ignitionMs || timestamp > horizonMs) throw new ManifestValidationError('manifest.observed timestamp lies outside replay window');
    previous = timestamp;
    requireHttps(observation.sourceUrl, `manifest.observed[${index}].sourceUrl`);
    requireHttps(observation.archiveUrl, `manifest.observed[${index}].archiveUrl`);
    requireTimestamp(observation.sourceFilenameTimestamp, `manifest.observed[${index}].sourceFilenameTimestamp`);
    requireTimestamp(observation.sourceAttributeTimestamp, `manifest.observed[${index}].sourceAttributeTimestamp`);
    requireHash(observation.sha256, `manifest.observed[${index}].sha256`);
    if (observation.geometry.type !== 'Polygon' || observation.geometry.coordinates.length < 1) {
      throw new ManifestValidationError(`manifest.observed[${index}].geometry must contain at least one ring`);
    }
    for (const [ringIndex, ring] of observation.geometry.coordinates.entries()) {
      if (ring.length < 4) throw new ManifestValidationError(`manifest.observed[${index}].geometry ring ${ringIndex} must be a closed polygon`);
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) throw new ManifestValidationError(`manifest.observed[${index}].geometry ring ${ringIndex} must be closed`);
    }
  }
}

/** Rejects a catalog that could blur the training/evaluation boundary. */
export function validateFixtureSeparation(manifests: readonly HistoricalReplayManifest[]): void {
  const training = manifests.filter((manifest) => manifest.role === 'training');
  const heldOut = manifests.filter((manifest) => manifest.role === 'held-out');
  if (training.length !== 1 || heldOut.length !== 1) throw new ManifestValidationError('catalog must contain exactly one training and one held-out manifest');
  if (training[0].incidentId === heldOut[0].incidentId) throw new ManifestValidationError('training and held-out fixtures must use distinct incident IDs');
  for (const manifest of manifests) validateHistoricalReplayManifest(manifest);
}
