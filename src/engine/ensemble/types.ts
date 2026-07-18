import type { BBox, EnvironmentState } from '../types';
import type { WindFieldSeries } from '../data/windField';

/**
 * ALL ignitions land at tick 0 — no ignition-timeline recording. Staged/timed
 * ignitions are an explicit non-goal (see the T12 task card).
 */
export interface EnsembleScenario {
  /** Flat `row * cols + col` cell indices, sorted ascending and deduped. */
  readonly ignitionCells: readonly number[];
  readonly horizonMinutes: number;
  /** `ceil(horizonMinutes / minutesPerTick)`, computed once at run start (see `horizon.ts`). */
  readonly horizonTicks: number;
}

/**
 * Frozen per-generation snapshot every member runs against — captured once
 * from the published generation's normalized artifacts at Run time. No
 * network, no provider re-fetch: the "never provider re-fetch in workers"
 * contract holds because every field here is plain, already-validated data.
 */
export interface EnsembleSnapshot {
  readonly rows: number;
  readonly cols: number;
  readonly cellSizeM: number;
  readonly bbox: BBox;
  /** Terrain/input identity — shared by every member; only `simSeed` varies per member. */
  readonly seed: number;
  readonly minutesPerTick: number;
  readonly spreadScale: number;
  readonly maxSpreadProb: number;
  readonly spottingEnabled: boolean;
  readonly elevation: Float32Array;
  readonly fuel: Uint8Array;
  readonly moisture1h: Float32Array;
  readonly moisture10h: Float32Array;
  readonly moisture100h: Float32Array;
  readonly evt: Int16Array;
  /** Normalized `normalized/weather.json` bytes; decoded per member, never re-fetched. */
  readonly weatherBytes: ArrayBuffer;
  readonly weatherProviderId: string;
  readonly env: EnvironmentState;
  /**
   * Present only when the generation has a solved terrain-wind field active.
   * Reused as-is — it is already validated and hash-bound into the run
   * manifest — never re-solved by a member/worker.
   */
  readonly windSeries?: WindFieldSeries;
}

/** Compact per-member arrival sentinel: reserves the Uint16 ceiling for "never ignited by horizon". */
export const ARRIVAL_NEVER = 0xffff;

/** One member's compact result: per-cell arrival tick (Uint16, `ARRIVAL_NEVER` = never). */
export interface EnsembleMemberResult {
  readonly memberSeed: number;
  readonly arrivalTicks: Uint16Array;
}

export interface EnsembleAggregate {
  readonly memberCount: number;
  readonly supportThreshold: number;
  readonly cellCount: number;
  /** Integer ignition counts across members, 0..N — divided only at render (P̂ = count / N). */
  readonly probabilityCounts: Uint32Array;
  /** Arrival-tick quantiles, conditional on ignition; -1 = masked (never-ignited or below support). */
  readonly arrivalP10Ticks: Int32Array;
  readonly arrivalP50Ticks: Int32Array;
  readonly arrivalP90Ticks: Int32Array;
}

export type EnsembleLayer = 'probability' | 'arrival';
export type ArrivalQuantile = 'p10' | 'p50' | 'p90';
