/**
 * Van Wagner (1977), "Conditions for the start and spread of crown fire",
 * Canadian Journal of Forest Research 7(1), 23–34.
 *
 * V1 implements initiation diagnosis only. It does not model active/passive
 * crown spread, consume canopy fuel, or modify the surface fire calculation.
 */
export const CROWN_INITIATION_DISCLOSURE = 'INITIATION DIAGNOSTIC ONLY · NO CROWN SPREAD MODEL' as const;
export const CROWN_MIXED_VINTAGE_PROVENANCE = 'MIXED-VINTAGE · LF2022 CBH / LF2024 FUEL-VEGETATION' as const;
export const VAN_WAGNER_1977_CITATION = 'Van Wagner, C.E. (1977), Conditions for the start and spread of crown fire, Canadian Journal of Forest Research 7:23–34.' as const;
export const VAN_WAGNER_CRITICAL_INTENSITY_EQUATION = 'Icrit_kW/m = (0.010 × CBH_m)^1.5' as const;
export const MW_PER_M_TO_KW_PER_M = 1_000;

export const CrownClassification = Object.freeze({
  Unevaluated: 0,
  SurfaceOnly: 1,
  CrownInitiated: 2,
  Rejected: 3,
} as const);
export type CrownClassificationCode = (typeof CrownClassification)[keyof typeof CrownClassification];

export type CrownDiagnosticReason =
  | 'surface-only'
  | 'crown-initiated'
  | 'canopy-data-unavailable'
  | 'invalid-canopy-base-height'
  | 'invalid-byram-intensity';

export const CROWN_DIAGNOSTIC_REASONS = Object.freeze([
  'surface-only',
  'crown-initiated',
  'canopy-data-unavailable',
  'invalid-canopy-base-height',
  'invalid-byram-intensity',
] as const satisfies readonly CrownDiagnosticReason[]);

export const CrownDiagnosticReasonCode = Object.freeze({
  SurfaceOnly: 0,
  CrownInitiated: 1,
  CanopyDataUnavailable: 2,
  InvalidCanopyBaseHeight: 3,
  InvalidByramIntensity: 4,
} as const);
export type CrownDiagnosticReasonCode = (typeof CrownDiagnosticReasonCode)[keyof typeof CrownDiagnosticReasonCode];

/** Van Wagner primary initiation threshold, with CBH supplied in metres. */
export function vanWagnerCriticalIntensityKWPerM(canopyBaseHeightM: number): number {
  if (!(canopyBaseHeightM > 0) || !Number.isFinite(canopyBaseHeightM)) return Number.NaN;
  return Math.pow(0.010 * canopyBaseHeightM, 1.5);
}

/** Explicit unit boundary from the typed Rothermel Byram result. */
export function byramIntensityKWPerM(byramIntensityMWPerM: number): number {
  return byramIntensityMWPerM * MW_PER_M_TO_KW_PER_M;
}

export interface CrownThresholdResult {
  classification: CrownClassificationCode;
  reason: CrownDiagnosticReasonCode;
  intensityKWPerM: number;
  criticalIntensityKWPerM: number;
}

/** Pure threshold classification; equality initiates crown fire. */
export function classifyCrownInitiationInto(
  output: CrownThresholdResult,
  canopyBaseHeightM: number,
  sourceIntensityMWPerM: number,
  canopyDataAvailable = true,
): void {
  output.intensityKWPerM = sourceIntensityMWPerM * MW_PER_M_TO_KW_PER_M;
  if (!canopyDataAvailable) {
    output.classification = CrownClassification.Rejected;
    output.reason = CrownDiagnosticReasonCode.CanopyDataUnavailable;
    output.criticalIntensityKWPerM = Number.NaN;
    return;
  }
  output.criticalIntensityKWPerM = vanWagnerCriticalIntensityKWPerM(canopyBaseHeightM);
  if (!Number.isFinite(output.criticalIntensityKWPerM)) {
    output.classification = CrownClassification.Rejected;
    output.reason = CrownDiagnosticReasonCode.InvalidCanopyBaseHeight;
    return;
  }
  if (!(output.intensityKWPerM > 0) || !Number.isFinite(output.intensityKWPerM)) {
    output.classification = CrownClassification.Rejected;
    output.reason = CrownDiagnosticReasonCode.InvalidByramIntensity;
    return;
  }
  const initiated = output.intensityKWPerM >= output.criticalIntensityKWPerM;
  output.classification = initiated ? CrownClassification.CrownInitiated : CrownClassification.SurfaceOnly;
  output.reason = initiated ? CrownDiagnosticReasonCode.CrownInitiated : CrownDiagnosticReasonCode.SurfaceOnly;
}

/** Allocating convenience API for reference calculations and inspection. */
export function classifyCrownInitiation(
  canopyBaseHeightM: number,
  byramIntensityMWPerM: number,
  canopyDataAvailable = true,
): CrownThresholdResult {
  const output: CrownThresholdResult = {
    classification: CrownClassification.Unevaluated,
    reason: CrownDiagnosticReasonCode.SurfaceOnly,
    intensityKWPerM: Number.NaN,
    criticalIntensityKWPerM: Number.NaN,
  };
  classifyCrownInitiationInto(output, canopyBaseHeightM, byramIntensityMWPerM, canopyDataAvailable);
  return output;
}

export const CROWN_EVENT_CAPACITY = 4096;
export interface CrownThresholdEvent {
  readonly tick: number;
  readonly sourceCell: number;
  readonly canopyBaseHeightM: number;
  readonly byramIntensityMWPerM: number;
  readonly criticalIntensityKWPerM: number;
  readonly classification: CrownClassificationCode;
  readonly reason: CrownDiagnosticReason;
  readonly provenance: typeof CROWN_MIXED_VINTAGE_PROVENANCE;
  readonly disclosure: typeof CROWN_INITIATION_DISCLOSURE;
}

/**
 * Fixed typed storage. `push` performs no transient array or object
 * allocation. `version` bumps on every `push`/`clear` (monotonic, wraps via
 * `>>> 0`); callers that only need a fresh array identity when content
 * actually changed should use `snapshot()`, not `entries()` — it reuses the
 * previously materialized array whenever the version is unchanged.
 */
export class CrownEventRing {
  readonly tick = new Int32Array(CROWN_EVENT_CAPACITY);
  readonly sourceCell = new Int32Array(CROWN_EVENT_CAPACITY);
  readonly canopyBaseHeightM = new Float32Array(CROWN_EVENT_CAPACITY);
  readonly byramIntensityMWPerM = new Float32Array(CROWN_EVENT_CAPACITY);
  readonly criticalIntensityKWPerM = new Float32Array(CROWN_EVENT_CAPACITY);
  readonly classification = new Uint8Array(CROWN_EVENT_CAPACITY);
  readonly reason = new Uint8Array(CROWN_EVENT_CAPACITY);
  readonly provenance = new Uint8Array(CROWN_EVENT_CAPACITY);
  private cursor = 0;
  private count = 0;
  private ver = 0;
  private snapshotVersion = -1;
  private snapshotCache: readonly CrownThresholdEvent[] = [];

  push(
    tick: number,
    sourceCell: number,
    canopyBaseHeightM: number,
    byramIntensityMWPerM: number,
    criticalIntensityKWPerM: number,
    classification: CrownClassificationCode,
    reason: CrownDiagnosticReasonCode,
  ): void {
    const i = this.cursor;
    this.tick[i] = tick;
    this.sourceCell[i] = sourceCell;
    this.canopyBaseHeightM[i] = canopyBaseHeightM;
    this.byramIntensityMWPerM[i] = byramIntensityMWPerM;
    this.criticalIntensityKWPerM[i] = criticalIntensityKWPerM;
    this.classification[i] = classification;
    this.reason[i] = reason;
    this.provenance[i] = 1;
    this.cursor = (i + 1) % CROWN_EVENT_CAPACITY;
    if (this.count < CROWN_EVENT_CAPACITY) this.count++;
    this.ver = (this.ver + 1) >>> 0;
  }

  clear(): void {
    this.cursor = 0;
    this.count = 0;
    this.ver = (this.ver + 1) >>> 0;
  }

  get size(): number {
    return this.count;
  }

  /** Monotonic counter bumped on every `push`/`clear`; `snapshot()` gates on this. */
  get version(): number {
    return this.ver;
  }

  entries(): readonly CrownThresholdEvent[] {
    const out: CrownThresholdEvent[] = [];
    const start = (this.cursor - this.count + CROWN_EVENT_CAPACITY) % CROWN_EVENT_CAPACITY;
    for (let n = 0; n < this.count; n++) {
      const i = (start + n) % CROWN_EVENT_CAPACITY;
      out.push({
        tick: this.tick[i],
        sourceCell: this.sourceCell[i],
        canopyBaseHeightM: this.canopyBaseHeightM[i],
        byramIntensityMWPerM: this.byramIntensityMWPerM[i],
        criticalIntensityKWPerM: this.criticalIntensityKWPerM[i],
        classification: this.classification[i] as CrownClassificationCode,
        reason: CROWN_DIAGNOSTIC_REASONS[this.reason[i]]!,
        provenance: CROWN_MIXED_VINTAGE_PROVENANCE,
        disclosure: CROWN_INITIATION_DISCLOSURE,
      });
    }
    return out;
  }

  /** Version-gated materialization: identity-stable across quiet ticks, a fresh array iff content changed since the last call. */
  snapshot(): readonly CrownThresholdEvent[] {
    if (this.snapshotVersion !== this.ver) {
      this.snapshotCache = this.entries();
      this.snapshotVersion = this.ver;
    }
    return this.snapshotCache;
  }
}
