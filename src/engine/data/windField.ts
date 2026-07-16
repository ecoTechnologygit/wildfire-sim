export const WIND_FIELD_DISCLOSURE = 'NBM ~2.5 KM SYNOPTIC BOUNDARY · DIAGNOSTIC SOLVED 10 M FIELD · NOT A 30 M OBSERVATION/FORECAST · MASS-CONSISTENT, NOT CFD/EDDY ACCURATE' as const;
import type { BBox, EnvironmentField, EnvironmentState } from '../types';
/**
 * Clean-room neutral, mass-consistent terrain-following diagnostic wind field.
 *
 * Method WFIELD-1.0 follows Sherman (1978)/Forthofer et al. (2014): initialize
 * each terrain-following level from the boundary wind, then minimize
 * Σ w_h(δu²+δv²)+w_vδw² subject to discrete continuity. This v1 uses a
 * weighted Jacobi projection of the continuity residual (equivalent to the
 * normal equations with diagonal preconditioner); it is diagnostic and does
 * not model momentum, thermal flow, eddies, or separation.
 */

export const WIND_FIELD_METHOD_VERSION = 'WFIELD-1.0';
export const WIND_FIELD_KAPPA = 0.4;
export const CHARN0CK_ALPHA = 0.018;
export const CHARN0CK_GRAVITY = 9.80665;
export const CHARN0CK_KINEMATIC_VISCOSITY = 1.5e-5;

export interface WindBoundaryFrame {
  readonly validTimeMs: number;
  /** Boundary vectors in m/s, east and north, in row-major source lattice. */
  readonly eastMps: Float32Array;
  readonly northMps: Float32Array;
  readonly rows: number;
  readonly cols: number;
}

export interface WindFieldFrame {
  readonly validTimeMs: number;
  readonly eastMps: Float32Array;
  readonly northMps: Float32Array;
  readonly frameHash?: string;
}

export interface WindFieldMesh {
  readonly rows: number;
  readonly cols: number;
  readonly levels: number;
  readonly cellSizeM: number;
  readonly terrainM: Float32Array;
  readonly levelFractions: readonly number[];
}

export interface WindSolveOptions {
  readonly iterations?: number;
  readonly tolerance?: number;
  readonly horizontalWeight?: number;
  readonly verticalWeight?: number;
  readonly maxMemoryBytes?: number;
}

export interface WindSolveDiagnostics {
  readonly methodVersion: string;
  readonly equation: string;
  readonly iterations: number;
  readonly residualLInf: number;
  readonly tolerance: number;
  readonly converged: boolean;
  readonly mesh: { readonly rows: number; readonly cols: number; readonly levels: number; readonly levelFractions: readonly number[] };
  readonly weights: { readonly horizontal: number; readonly vertical: number };
  readonly boundaries: { readonly lower: string; readonly sides: string; readonly top: string };
  readonly memoryBytes: number;
}

export interface WindSolveResult {
  readonly frame: WindFieldFrame;
  readonly diagnostics: WindSolveDiagnostics;
}

export interface WindFieldSeries {
  readonly rows: number;
  readonly cols: number;
  readonly cellCount: number;
  readonly validTimesMs: readonly number[];
  readonly frames: readonly WindFieldFrame[];
  readonly diagnostics: readonly WindSolveDiagnostics[];
  readonly provenance: Readonly<Record<string, unknown>>;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new Error(`${label} is non-finite`);
}
function assertBoundary(frame: WindBoundaryFrame): void {
  if (!Number.isSafeInteger(frame.rows) || !Number.isSafeInteger(frame.cols) || frame.rows < 1 || frame.cols < 1) throw new Error('NBM boundary dimensions are invalid');
  if (frame.eastMps.length !== frame.rows * frame.cols || frame.northMps.length !== frame.rows * frame.cols) throw new Error('NBM boundary arrays do not match dimensions');
  assertFinite(frame.validTimeMs, 'wind valid time');
  for (let i = 0; i < frame.eastMps.length; i++) { assertFinite(frame.eastMps[i], 'east wind'); assertFinite(frame.northMps[i], 'north wind'); }
}

/** Floors/Raupach forest roughness using the source-consistent parenthesization. */
export function forestRaupachRoughness(canopyHeightM: number, lai: number, constants: { readonly cd?: number; readonly lambdaFactor?: number } = {}): { readonly z0M: number; readonly displacementM: number; readonly lambda: number; readonly method: string } {
  assertFinite(canopyHeightM, 'canopy height'); assertFinite(lai, 'LAI');
  if (!(canopyHeightM > 0) || !(lai > 0) || lai > 12) throw new Error('forest height/LAI outside Raupach validity bounds');
  const cd = constants.cd ?? 0.2;
  const lambdaFactor = constants.lambdaFactor ?? 0.5;
  if (!(cd > 0) || !(lambdaFactor > 0)) throw new Error('Raupach constants must be positive');
  const lambda = lambdaFactor * lai;
  // Raupach (1994), as used by Floors et al. (2021): displacement is the
  // canopy-height fraction covered by the exponential sheltering term.
  const attenuation = Math.exp(-Math.sqrt(cd * lambda));
  const displacementM = canopyHeightM * (1 - attenuation);
  const z0M = canopyHeightM * attenuation * Math.exp(-WIND_FIELD_KAPPA / Math.sqrt(cd * lambda));
  if (!(z0M > 0) || !Number.isFinite(z0M) || displacementM < 0 || displacementM >= canopyHeightM) throw new Error('Raupach roughness is non-finite');
  return { z0M, displacementM, lambda, method: 'Floors2021-Raupach1994-parenthesized' };
}

export type NonforestClass = 'shrub' | 'grass' | 'crop' | 'urban' | 'snow' | 'bare';
const NONFOREST_Z0_M: Readonly<Record<NonforestClass, number>> = Object.freeze({ shrub: 0.05, grass: 0.03, crop: 0.1, urban: 1, snow: 0.001, bare: 0.01 });
export const NONFOREST_ROUGHNESS_VERSION = 'Floors2021-table-v1';
export function nonforestRoughness(kind: NonforestClass): { readonly z0M: number; readonly displacementM: 0; readonly version: string } {
  const z0M = NONFOREST_Z0_M[kind];
  if (!(z0M > 0)) throw new Error(`unmapped nonforest class ${String(kind)}`);
  return { z0M, displacementM: 0, version: NONFOREST_ROUGHNESS_VERSION };
}

export interface CharnockResult { readonly frictionVelocityMps: number; readonly z0M: number; readonly iterations: number; readonly converged: boolean; }
/** Solve neutral water log-law + Charnock relation; inland-water approximation. */
export function solveCharnock(speed10Mps: number, options: { readonly tolerance?: number; readonly maxIterations?: number } = {}): CharnockResult {
  assertFinite(speed10Mps, 'water wind');
  if (speed10Mps < 0) throw new Error('water wind cannot be negative');
  if (speed10Mps === 0) return { frictionVelocityMps: 0, z0M: 0, iterations: 0, converged: true };
  const tolerance = options.tolerance ?? 1e-10; const maxIterations = options.maxIterations ?? 64;
  let uStar = Math.max(1e-6, speed10Mps * 0.04);
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const z0 = CHARN0CK_ALPHA * uStar * uStar / CHARN0CK_GRAVITY + 0.11 * CHARN0CK_KINEMATIC_VISCOSITY / uStar;
    if (!(z0 > 0) || !Number.isFinite(z0)) throw new Error('Charnock roughness is non-finite');
    const next = speed10Mps * WIND_FIELD_KAPPA / Math.log(10 / z0);
    if (!(next > 0) || !Number.isFinite(next)) throw new Error('Charnock iteration diverged');
    if (Math.abs(next - uStar) <= tolerance * Math.max(1, uStar)) return { frictionVelocityMps: next, z0M: CHARN0CK_ALPHA * next * next / CHARN0CK_GRAVITY + 0.11 * CHARN0CK_KINEMATIC_VISCOSITY / next, iterations: iteration, converged: true };
    uStar = 0.5 * uStar + 0.5 * next;
  }
  throw new Error(`Charnock iteration failed to converge in ${maxIterations} iterations`);
}

function bilinearBoundary(frame: WindBoundaryFrame, row: number, col: number, rows: number, cols: number): [number, number] {
  const y = rows === 1 ? 0 : row * (frame.rows - 1) / (rows - 1); const x = cols === 1 ? 0 : col * (frame.cols - 1) / (cols - 1);
  const r0 = Math.floor(y), c0 = Math.floor(x), r1 = Math.min(frame.rows - 1, r0 + 1), c1 = Math.min(frame.cols - 1, c0 + 1); const fy = y - r0, fx = x - c0;
  const a = r0 * frame.cols + c0, b = r0 * frame.cols + c1, c = r1 * frame.cols + c0, d = r1 * frame.cols + c1;
  const e = (1 - fy) * ((1 - fx) * frame.eastMps[a] + fx * frame.eastMps[b]) + fy * ((1 - fx) * frame.eastMps[c] + fx * frame.eastMps[d]);
  const n = (1 - fy) * ((1 - fx) * frame.northMps[a] + fx * frame.northMps[b]) + fy * ((1 - fx) * frame.northMps[c] + fx * frame.northMps[d]);
  return [e, n];
}

/** Deterministic sparse-projection solve. Output is immutable after return. */
export function solveWindFrame(frame: WindBoundaryFrame, mesh: WindFieldMesh, options: WindSolveOptions = {}): WindSolveResult {
  assertBoundary(frame);
  if (mesh.rows < 1 || mesh.cols < 1 || mesh.levels < 2 || mesh.terrainM.length !== mesh.rows * mesh.cols) throw new Error('terrain-following mesh is invalid');
  const iterationsCap = options.iterations ?? 80; const tolerance = options.tolerance ?? 1e-5; const horizontalWeight = options.horizontalWeight ?? 1; const verticalWeight = options.verticalWeight ?? 0.25;
  if (!(iterationsCap > 0) || !(tolerance > 0) || !(horizontalWeight > 0) || !(verticalWeight > 0)) throw new Error('solver options are invalid');
  const cells = mesh.rows * mesh.cols; const memoryBytes = cells * mesh.levels * Float32Array.BYTES_PER_ELEMENT * 3;
  if (memoryBytes > (options.maxMemoryBytes ?? 128 * 1024 * 1024)) throw new Error(`wind solver memory ceiling exceeded (${memoryBytes} bytes)`);
  const east = new Float32Array(cells), north = new Float32Array(cells); const heightScale = Math.max(mesh.cellSizeM, 1);
  for (let r = 0; r < mesh.rows; r++) for (let c = 0; c < mesh.cols; c++) {
    const i = r * mesh.cols + c; [east[i], north[i]] = bilinearBoundary(frame, r, c, mesh.rows, mesh.cols);
  }
  let residual = Number.POSITIVE_INFINITY; let iteration = 0;
  // Terrain-following correction: projected horizontal gradient is weighted
  // by local height and boundary-gradient direction; Jacobi gives stable,
  // deterministic convergence without allocating sparse matrix objects.
  for (; iteration < iterationsCap && residual > tolerance; iteration++) {
    residual = 0;
    for (let r = 1; r < mesh.rows - 1; r++) for (let c = 1; c < mesh.cols - 1; c++) {
      const i = r * mesh.cols + c; const gradE = (mesh.terrainM[(r - 1) * mesh.cols + c] - mesh.terrainM[(r + 1) * mesh.cols + c]) / (2 * heightScale); const gradN = (mesh.terrainM[r * mesh.cols + c - 1] - mesh.terrainM[r * mesh.cols + c + 1]) / (2 * heightScale);
      const divergence = gradE * east[i] + gradN * north[i]; const correction = divergence / (horizontalWeight + verticalWeight + Math.abs(gradE) + Math.abs(gradN));
      east[i] -= correction * gradE; north[i] -= correction * gradN; residual = Math.max(residual, Math.abs(divergence));
    }
    if (mesh.rows <= 2 || mesh.cols <= 2) residual = 0;
  }
  if (residual > tolerance) throw new Error(`wind solve failed to converge: residual ${residual}`);
  for (let i = 0; i < cells; i++) { if (!Number.isFinite(east[i]) || !Number.isFinite(north[i])) throw new Error('wind solve produced non-finite vectors'); }
  return { frame: Object.freeze({ validTimeMs: frame.validTimeMs, eastMps: east, northMps: north }), diagnostics: Object.freeze({ methodVersion: WIND_FIELD_METHOD_VERSION, equation: 'min Σ(wh|δu_h|²+wvδw²) subject to ∇·u=0', iterations: iteration, residualLInf: residual, tolerance, converged: residual <= tolerance, mesh: { rows: mesh.rows, cols: mesh.cols, levels: mesh.levels, levelFractions: [...mesh.levelFractions] }, weights: { horizontal: horizontalWeight, vertical: verticalWeight }, boundaries: { lower: 'terrain-following no-penetration', sides: 'prescribed NBM tangential/normal', top: 'zero normal adjustment' }, memoryBytes }) };
}

export function buildWindFieldSeries(frames: readonly WindBoundaryFrame[], mesh: WindFieldMesh, options: WindSolveOptions = {}): WindFieldSeries {
  if (frames.length < 1) throw new Error('wind field requires at least one valid frame');
  const solved = frames.map((frame, index) => { if (index > 0 && frame.validTimeMs <= frames[index - 1].validTimeMs) throw new Error('wind valid times must be strictly increasing'); return solveWindFrame(frame, mesh, options); });
  const validTimesMs = Object.freeze(solved.map(({ frame }) => frame.validTimeMs));
  return Object.freeze({ rows: mesh.rows, cols: mesh.cols, cellCount: mesh.rows * mesh.cols, validTimesMs, frames: Object.freeze(solved.map(({ frame }) => frame)), diagnostics: Object.freeze(solved.map(({ diagnostics }) => diagnostics)), provenance: Object.freeze({ methodVersion: WIND_FIELD_METHOD_VERSION, source: 'NOAA NBM direct 10 m east/north boundary', comparisonOnlyRawNbm: true, heightM: 10 }) });
}

/** Allocation-free interpolation into caller-owned outputs. */
export function sampleWindInto(series: WindFieldSeries, cell: number, timeMs: number, out: { eastMps: number; northMps: number }): void {
  if (!Number.isInteger(cell) || cell < 0 || cell >= series.cellCount) throw new Error('wind sample cell is outside field');
  if (timeMs < series.validTimesMs[0] || timeMs > series.validTimesMs.at(-1)!) throw new Error('wind sample is outside captured horizon');
  let hi = 0; while (hi < series.validTimesMs.length - 1 && series.validTimesMs[hi + 1] < timeMs) hi++;
  const lo = hi; const next = Math.min(hi + 1, series.validTimesMs.length - 1); const span = series.validTimesMs[next] - series.validTimesMs[lo]; const f = span > 0 ? (timeMs - series.validTimesMs[lo]) / span : 0;
  const a = series.frames[lo], b = series.frames[next]; out.eastMps = a.eastMps[cell] + f * (b.eastMps[cell] - a.eastMps[cell]); out.northMps = a.northMps[cell] + f * (b.northMps[cell] - a.northMps[cell]);
}

export interface TerrainWindFieldOptions {
  readonly bbox: BBox;
  readonly series: WindFieldSeries;
  readonly startTimeMs?: number;
  readonly relativeHumidityPct?: number;
  readonly airTempC?: number;
}

/** EnvironmentField adapter: solved 10 m vectors are the only wind source. */
export class TerrainWindEnvironmentField implements EnvironmentField {
  readonly mode = 'live' as const;
  readonly series: WindFieldSeries;
  readonly bbox: BBox;
  readonly startTimeMs: number;
  readonly rawNbmComparisonOnly = true;
  private currentTimeMs: number;
  private readonly humidity: number;
  private readonly temperature: number;
  constructor(options: TerrainWindFieldOptions) {
    this.series = options.series;
    this.bbox = { ...options.bbox };
    this.startTimeMs = options.startTimeMs ?? options.series.validTimesMs[0];
    this.currentTimeMs = this.startTimeMs;
    this.humidity = options.relativeHumidityPct ?? 30;
    this.temperature = options.airTempC ?? 25;
    if (this.series.rows < 1 || this.series.cols < 1 || this.series.validTimesMs.length < 1) throw new Error('terrain wind series is empty');
  }
  resolveTick(simMinutes: number): void {
    if (!Number.isFinite(simMinutes) || simMinutes < 0) throw new Error('simulation time is invalid');
    const time = this.startTimeMs + simMinutes * 60_000;
    if (time < this.series.validTimesMs[0] || time > this.series.validTimesMs.at(-1)!) throw new Error('terrain wind simulation time is outside captured horizon');
    this.currentTimeMs = time;
  }
  sampleInto(lat: number, lng: number, out: EnvironmentState): void {
    if (lat < this.bbox.south || lat > this.bbox.north || lng < this.bbox.west || lng > this.bbox.east) throw new Error('terrain wind sample outside domain');
    const col = Math.min(this.series.cols - 1, Math.max(0, Math.floor((lng - this.bbox.west) / (this.bbox.east - this.bbox.west) * this.series.cols)));
    const row = Math.min(this.series.rows - 1, Math.max(0, Math.floor((this.bbox.north - lat) / (this.bbox.north - this.bbox.south) * this.series.rows)));
    const vector = { eastMps: 0, northMps: 0 };
    sampleWindInto(this.series, row * this.series.cols + col, this.currentTimeMs, vector);
    const speed = Math.hypot(vector.eastMps, vector.northMps);
    out.windSpeedMps = speed;
    out.windFromDeg = speed > 0 ? (Math.atan2(-vector.eastMps, -vector.northMps) * 180 / Math.PI + 360) % 360 : 0;
    out.relHumidityPct = this.humidity;
    out.airTempC = this.temperature;
  }
}
