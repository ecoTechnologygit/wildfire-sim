import type { BBox, GridConfig, SimTuning } from '../types';

export type FixtureRole = 'training' | 'held-out';

export interface ReplayGrid {
  /** Coordinate reference system used by every geometry in this manifest. */
  crs: string;
  originX: number;
  originY: number;
  rows: number;
  cols: number;
  cellSizeM: number;
  /** WGS84 extent this projected grid covers; drives the ordinary engine grid config. */
  bbox: BBox;
}

export interface ReplayInputArtifact {
  path: string;
  sha256: string;
  sourceUrl: string;
  /** Exact immutable capture URL of the committed bytes, when the source is archival. */
  archiveUrl?: string;
  sourceLicense: string;
  acquiredAt: string;
  transformation: string;
}

export interface PolygonGeometry {
  /** GeoJSON-style closed rings in the manifest grid's CRS; even-odd interior rule. */
  type: 'Polygon';
  coordinates: readonly (readonly (readonly [number, number])[])[];
}

export interface ObservedProgression {
  /** Scoring truth, UTC; equals the source perimeter datetime. */
  timestamp: string;
  geometry: PolygonGeometry;
  /** Original source artifact URL (may be decommissioned). */
  sourceUrl: string;
  /** Exact immutable capture URL of the committed raw bytes. */
  archiveUrl: string;
  /** Datetime encoded in the source artifact filename. */
  sourceFilenameTimestamp: string;
  /** Perimeter datetime carried in the source attribute table (UTC). */
  sourceAttributeTimestamp: string;
  sha256: string;
}

export interface HistoricalReplayManifest {
  version: 1;
  role: FixtureRole;
  /** Stable incident identifier from the selected lawful source, not a display name. */
  incidentId: string;
  incidentName: string;
  vegetation: 'Douglas-fir forest';
  region: 'Northern California';
  ignitionTime: string;
  /** Grid cell first ignited by the replay; derived from recorded ignition evidence. */
  ignitionCell: { row: number; col: number };
  replayHorizon: string;
  tickMinutes: number;
  /** Simulation RNG seed; fixed so replays are bit-reproducible. */
  seed: number;
  grid: ReplayGrid;
  /** Every local input is redistributable and content-addressed. */
  inputs: {
    terrain: ReplayInputArtifact;
    fuel: ReplayInputArtifact;
    moisture: ReplayInputArtifact;
    weather: ReplayInputArtifact;
  };
  observed: readonly ObservedProgression[];
  provenance: {
    /** Human name of the lawful source of progression truth. */
    source: string;
    /** Collection-level URL of the source archive. */
    sourceUrl: string;
    datasetUrl: string;
    license: string;
    licenseUrl: string;
    acquiredAt: string;
  };
}

export interface BurnedRaster {
  rows: number;
  cols: number;
  /** 1 when the common-grid cell is burned. */
  cells: Uint8Array;
}

export interface TimestampScore {
  timestamp: string;
  iou: number;
  symmetricMeanBoundaryDistanceM: number;
}

export interface ArrivalScore {
  meanIntervalExceedanceMinutes: number;
  withinIntervalFraction: number;
  observableCells: number;
}

export interface ReplayScores {
  perTimestamp: readonly TimestampScore[];
  macroIou: number;
  macroSymmetricMeanBoundaryDistanceM: number;
  arrival: ArrivalScore;
}

export interface HeldOutRatchet {
  version: 1;
  fixtureHashes: readonly string[];
  iou: {
    macroFloor: number;
    perTimestampFloors: Readonly<Record<string, number>>;
  };
  boundaryDistanceM: {
    macroCeiling: number;
    perTimestampCeilings: Readonly<Record<string, number>>;
  };
  arrival: {
    meanIntervalExceedanceCeilingMinutes: number;
    withinIntervalFractionFloor: number;
  };
}

export interface HeldOutRatchetResult {
  passed: boolean;
  failures: readonly string[];
}

/** Engine inputs are intentionally ordinary engine contracts, never a second propagation model. */
export interface HeadlessReplayOptions {
  grid: GridConfig;
  tuning?: Partial<SimTuning>;
  ignition: { row: number; col: number };
  /** UTC milliseconds at simulation tick zero. */
  startedAtMs: number;
  snapshotTimesMs: readonly number[];
  bbox: BBox;
}
