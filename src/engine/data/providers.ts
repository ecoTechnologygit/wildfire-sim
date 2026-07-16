import type { SimGrid } from '../grid';

/** Provenance of an input: how the data currently reaches the simulation. */
export type SourceMode = 'manual' | 'synthetic' | 'live' | 'replay' | 'planned';

export interface DataSourceRef {
  name: string;
  mode: SourceMode;
  url?: string;
  note?: string;
}

export interface PreparedRawArtifact {
  /** Stable provider-local role, used to derive the canonical bundle path. */
  readonly role: string;
  readonly contentType: string;
  readonly sourceUrl: string | null;
  /** A defensive copy is returned so provider-owned capture bytes cannot be mutated. */
  readonly bytes: ArrayBuffer;
}

export interface ProviderCoverage {
  readonly coveredCells: number;
  readonly totalCells: number;
  readonly percent: number;
}

export interface ProviderResolution {
  readonly x: number;
  readonly y: number;
  readonly unit: 'm' | 'degree' | 'simulation-cell';
}

export interface ProviderNodata {
  readonly count: number;
  readonly value: number | null;
}

/**
 * Immutable acquisition identity produced only after a provider has validated
 * and atomically installed its prepared layer. Publication treats a missing
 * result as an incomplete input, never as presentation metadata.
 */
export interface PreparedProviderResult {
  readonly providerId: string;
  readonly providerVersion: string;
  readonly source: DataSourceRef;
  readonly requestedAtMs: number;
  readonly retrievedAtMs: number;
  readonly validTimesMs: readonly number[];
  readonly coverage: ProviderCoverage;
  readonly resolution: ProviderResolution;
  readonly nodata: ProviderNodata;
  readonly normalization?: {
    readonly decision: 'none' | 'unknown-to-barren';
    readonly affectedCells: number;
    readonly replacementValue: number | null;
  };
  readonly captureFreshness?: {
    readonly validTimeMs: number;
    readonly maxAgeMs: number;
  };
  readonly configurationIdentity: string;
  readonly rawArtifacts: readonly PreparedRawArtifact[];
}

/** Defensive snapshot boundary between mutable provider internals and publication. */
export function copyPreparedProviderResult(value: PreparedProviderResult): PreparedProviderResult {
  return Object.freeze({
    ...value,
    source: Object.freeze({ ...value.source }),
    validTimesMs: Object.freeze([...value.validTimesMs]),
    coverage: Object.freeze({ ...value.coverage }),
    resolution: Object.freeze({ ...value.resolution }),
    nodata: Object.freeze({ ...value.nodata }),
    normalization: Object.freeze(value.normalization ? { ...value.normalization } : { decision: 'none' as const, affectedCells: 0, replacementValue: null }),
    captureFreshness: value.captureFreshness ? Object.freeze({ ...value.captureFreshness }) : undefined,
    rawArtifacts: Object.freeze(value.rawArtifacts.map((artifact) => Object.freeze({ ...artifact, bytes: artifact.bytes.slice(0) }))),
  });
}

/** Freezes already-private backing stores without copying; used only after an ownership transfer. */
export function ownPreparedProviderResult(value: PreparedProviderResult): PreparedProviderResult {
  return Object.freeze({
    ...value,
    source: Object.freeze({ ...value.source }),
    validTimesMs: Object.freeze([...value.validTimesMs]),
    coverage: Object.freeze({ ...value.coverage }),
    resolution: Object.freeze({ ...value.resolution }),
    nodata: Object.freeze({ ...value.nodata }),
    normalization: Object.freeze(value.normalization ? { ...value.normalization } : { decision: 'none' as const, affectedCells: 0, replacementValue: null }),
    captureFreshness: value.captureFreshness ? Object.freeze({ ...value.captureFreshness }) : undefined,
    rawArtifacts: Object.freeze(value.rawArtifacts.map((artifact) => Object.freeze({ ...artifact }))),
  });
}
/**
 * A LayerProvider populates one (or more) grid layers for the simulation
 * area. Providers are the second extension point of the framework: replacing
 * a synthetic provider with one that fetches a public dataset upgrades the
 * whole simulation without touching the engine or the factors.
 *
 * - `fill` MUST be deterministic w.r.t. `grid.seed` + `grid.bbox` (reproducibility).
 * - May be async (network fetch); the engine awaits required providers in `ready`.
 * - Optional background providers MUST implement `dispose` when they own abortable
 *   work so a replaced engine cannot retain a request or callback.
 */
export interface LayerProvider {
  id: string;
  source: DataSourceRef;
  fill(grid: SimGrid): void | Promise<void>;
  dispose?(): void;
  /** Available only after `fill` has completed successfully. */
  prepared?(): PreparedProviderResult | null;
  /** Transfers provider-owned capture bytes exactly once to the generation artifact owner. */
  takePrepared?(): PreparedProviderResult | null;
  /** Releases capture bytes when a private or superseded generation is discarded. */
  releasePrepared?(): void;
}

export interface ProviderSet {
  elevation: LayerProvider;
  fuel: LayerProvider;
  deadFuelMoisture: LayerProvider;
  /**
   * Mandatory eligibility data when spotting is requested. Its failure is
   * fail-closed for spotting, but must not make established local spread
   * unavailable.
   */
  spottingEligibility?: LayerProvider;
  /**
   * Mandatory for crown-initiation diagnostics. Its failure is fail-closed
   * for classification and never disables established surface simulation.
   */
  crown?: LayerProvider;
  /** Optional complete solved terrain wind provider; raw NBM remains comparison-only. */
  windField?: LayerProvider;
}
