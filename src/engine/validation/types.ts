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
}

export interface ReplayInputArtifact {
  path: string;
  sha256: string;
  sourceUrl: string;
  sourceLicense: string;
  acquiredAt: string;
  transformation: string;
}

export interface PolygonGeometry {
  /** Closed exterior rings in the manifest grid's CRS. */
  type: 'Polygon';
  coordinates: readonly (readonly [number, number])[];
}

export interface ObservedProgression {
  timestamp: string;
  geometry: PolygonGeometry;
  sourceUrl: string;
  sha256: string;
}

export interface HistoricalReplayManifest {
  version: 1;
  role: FixtureRole;
  /** Immutable source identifier, not a display name or search query. */
  egpIncidentId: string;
  incidentName: string;
  vegetation: 'Douglas-fir forest';
  region: 'Northern California';
  ignitionTime: string;
  replayHorizon: string;
  tickMinutes: number;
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
    portalUrl: string;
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
